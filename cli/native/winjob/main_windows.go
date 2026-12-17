// The owner of the command job lives only until the shell exits. The Pi host
// stays outside all jobs, including when the shell exhausts its entire budget.
package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"unsafe"

	winjob "github.com/kolesnikovae/go-winjob"
	"github.com/kolesnikovae/go-winjob/jobapi"
	"golang.org/x/sys/windows"
)

const (
	jobList   = 0x0002000D // PROC_THREAD_ATTRIBUTE_JOB_LIST, Windows 10+
	limitExit = 0x5D000001
	setupExit = 0x5D000002
)

func main() {
	code, err := run(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "UD job:", err)
		code = setupExit
	}
	os.Exit(int(code))
}

// Arguments are three MiB budgets (session, agent, command), two random
// grouping IDs shared by concurrent calls and the unmodified shell argv.
func run(args []string) (uint32, error) {
	if len(args) < 6 || len(args[3]) != 36 || len(args[4]) != 36 {
		return 0, errors.New("invalid job arguments")
	}
	names := []string{"Local\\UD-" + args[3], "Local\\UD-" + args[3] + "-" + args[4], ""}
	var jobs []windows.Handle
	var task *winjob.JobObject
	for i, name := range names {
		mb, err := strconv.ParseUint(args[i], 10, 30)
		if err != nil || mb < 32 || uint64(uintptr(mb<<20)) != mb<<20 {
			return 0, errors.New("invalid job budget")
		}
		limits := []winjob.Limit{winjob.WithJobMemoryLimit(uintptr(mb << 20))}
		if name == "" {
			limits = append(limits, winjob.LimitKillOnJobClose)
		}
		task, err = winjob.Create(name, limits...)
		if err != nil {
			return 0, err
		}
		defer task.Close()
		jobs = append(jobs, windows.Handle(task.Handle))
	}
	port, err := winjob.CreatePort(task)
	if err != nil {
		return 0, err
	}
	defer port.Close()
	process, err := start(args[5:], jobs)
	if err != nil {
		return 0, err
	}
	defer windows.CloseHandle(process)
	return wait(process, task, windows.Handle(port))
}

// Attach the full hierarchy in CreateProcess. There is no interval during
// which the target can run unbounded or be left suspended by a cancelled call.
func start(argv []string, jobs []windows.Handle) (windows.Handle, error) {
	file, err := exec.LookPath(argv[0])
	if err != nil {
		return 0, err
	}
	path, err := windows.UTF16PtrFromString(file)
	if err != nil {
		return 0, err
	}
	command, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(argv))
	if err != nil {
		return 0, err
	}
	attrs, err := windows.NewProcThreadAttributeList(2)
	if err != nil {
		return 0, err
	}
	defer attrs.Delete()
	stdio := []windows.Handle{windows.Stdin, windows.Stdout, windows.Stderr}
	for _, h := range stdio {
		if err := windows.SetHandleInformation(h, windows.HANDLE_FLAG_INHERIT, windows.HANDLE_FLAG_INHERIT); err != nil {
			return 0, err
		}
	}
	for kind, list := range map[uintptr][]windows.Handle{jobList: jobs, windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST: stdio} {
		if err := attrs.Update(kind, unsafe.Pointer(&list[0]), uintptr(len(list))*unsafe.Sizeof(list[0])); err != nil {
			return 0, err
		}
	}
	var si windows.StartupInfoEx
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = windows.STARTF_USESTDHANDLES
	si.StdInput, si.StdOutput, si.StdErr = stdio[0], stdio[1], stdio[2]
	si.ProcThreadAttributeList = attrs.List()
	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_NO_WINDOW)
	err = windows.CreateProcess(path, command, nil, nil, true, flags, nil, nil, &si.StartupInfo, &pi)
	runtime.KeepAlive(stdio)
	runtime.KeepAlive(jobs)
	if err != nil {
		return 0, err
	}
	windows.CloseHandle(pi.Thread)
	return pi.Process, nil
}

func wait(process windows.Handle, task *winjob.JobObject, port windows.Handle) (uint32, error) {
	// Queue the exit behind any already-delivered limit event. Windows enforces
	// the budget even when no notification is delivered.
	done := make(chan error, 1)
	go func() {
		_, err := windows.WaitForSingleObject(process, windows.INFINITE)
		done <- err
		windows.PostQueuedCompletionStatus(port, 0, 0, nil)
	}()
	hit := false
	for {
		var event uint32
		var key uintptr
		var data *windows.Overlapped
		if err := windows.GetQueuedCompletionStatus(port, &event, &key, &data, windows.INFINITE); err != nil {
			return 0, err
		}
		if event == 0 {
			if err := <-done; err != nil {
				return 0, err
			}
			break
		}
		if event == uint32(jobapi.JOB_OBJECT_MSG_JOB_MEMORY_LIMIT) && !hit {
			hit = true
			if err := task.Terminate(); err != nil {
				return 0, err
			}
		}
	}
	if hit {
		return limitExit, nil
	}
	var code uint32
	err := windows.GetExitCodeProcess(process, &code)
	return code, err
}
