import json
import shlex
import subprocess
from pathlib import Path


def answer(messages, ssh_host, chat_url, model):
    payload = {"model": model, "messages": messages, "stream": True}
    command = ["ssh.exe", "-T", "-o", "BatchMode=yes", "--", ssh_host,
               "curl", "--no-buffer", "--fail-with-body", "--silent", "--show-error",
               "-H", "'Content-Type: application/json'", "--data-binary", "@-",
               shlex.quote(chat_url)]
    chunks = []
    finished = False
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as process:
        try:
            process.stdin.write(json.dumps(payload).encode("ascii"))
            process.stdin.close()
            for line in process.stdout:
                event = line.decode("utf-8").strip()
                if not event:
                    continue
                if not event.startswith("data:"):
                    print(event, flush=True)
                    continue
                data = event[5:].strip()
                if data == "[DONE]":
                    finished = True
                    break
                message = json.loads(data)
                if "error" in message:
                    raise RuntimeError(message["error"])
                for choice in message.get("choices", []):
                    content = choice.get("delta", {}).get("content") or ""
                    chunks.append(content)
                    print(content, end="", flush=True)
            status = process.wait()
            if status or not finished:
                raise RuntimeError(f"连接中断（SSH 退出码 {status}）")
        finally:
            if process.poll() is None:
                process.terminate()
    return "".join(chunks)


def main():
    config_path = Path(__file__).with_suffix(".local.json")
    try:
        config = json.loads(config_path.read_text(encoding="utf-8-sig"))
        ssh_host = config["ssh_host"].strip()
        chat_url = config["chat_url"].strip()
        model = config.get("model", "dolphin-24b-q8").strip()
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        raise SystemExit(f"请按 README.md 配置 {config_path.name}。{error}") from error
    if not ssh_host or not model or not chat_url.startswith(("http://", "https://")):
        raise SystemExit(f"请在 {config_path.name} 填写 SSH 主机别名、聊天接口地址和模型名。")
    history = []
    print(f"{model}  |  A100\n输入消息后按回车。/new 开始新对话，/exit 退出。")
    while True:
        try:
            prompt = input("\n你 > ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if prompt == "/exit":
            break
        if prompt == "/new":
            history.clear()
            print("已开始新对话。")
            continue
        if prompt:
            messages = history + [{"role": "user", "content": prompt}]
            print(f"{model} > ", end="", flush=True)
            try:
                reply = answer(messages, ssh_host, chat_url, model)
                history = messages + [{"role": "assistant", "content": reply}]
            except KeyboardInterrupt:
                print("已中断。", end="")
            except (OSError, RuntimeError, ValueError) as error:
                print(error, end="")
            print()


if __name__ == "__main__":
    main()
