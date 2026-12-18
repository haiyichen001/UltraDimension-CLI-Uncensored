[Setup]
AppId=UltraDimension.Pi
AppName=UltraDimension
AppVersion={#Version}
AppPublisher=Shanghai UltraDimension Technology Co., Ltd.
AppCopyright=Copyright (c) 2026 Shanghai UltraDimension Technology Co., Ltd.
DefaultDirName={localappdata}\Programs\UltraDimensionPi
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
DisableProgramGroupPage=yes
DisableDirPage=no
ChangesEnvironment=yes
Compression=lzma/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
Uninstallable=not IsSmokeTest
CreateUninstallRegKey=not IsSmokeTest

[Tasks]
Name: addpath; Description: "Add ud to the user PATH"
Name: desktopicon; Description: "Create desktop shortcuts"; Flags: unchecked

[Files]
Source: "{#SourcePath}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\UltraDimension"; Filename: "{app}\ud.cmd"; WorkingDir: "{%USERPROFILE}"; Check: not IsSmokeTest
Name: "{userdesktop}\UltraDimension"; Filename: "{app}\ud.cmd"; WorkingDir: "{%USERPROFILE}"; Tasks: desktopicon
Name: "{userdesktop}\UltraDimension Resume"; Filename: "{app}\ud.cmd"; Parameters: "--resume"; WorkingDir: "{%USERPROFILE}"; Tasks: desktopicon

[Code]
function IsSmokeTest: Boolean;
begin
  Result := ExpandConstant('{param:UDTEST|0}') = '1';
end;

procedure ConnectPortal;
var Name, Prefix, Ref, Args: String; I, ResultCode: Integer;
begin
  if WizardSilent then exit;
  Name := ExtractFileName(ExpandConstant('{srcexe}'));
  Prefix := 'ud-{#Version}-win32-x64-setup-';
  if Copy(Name, 1, Length(Prefix)) <> Prefix then exit;
  Ref := Copy(Name, Length(Prefix) + 1, 32);
  if Length(Ref) <> 32 then exit;
  for I := 1 to Length(Ref) do
    if Pos(Copy(Ref,I,1), '0123456789abcdef') = 0 then exit;
  WizardForm.StatusLabel.Caption := 'Connecting to your UltraDimension account in the browser...';
  Args := '"' + ExpandConstant('{app}\package\lib\portal.mjs') + '" ' + Ref;
  if not Exec(ExpandConstant('{app}\node.exe'), Args, ExpandConstant('{app}'),
              SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
    MsgBox('UD is installed. Account linking did not finish. Download again while signed in or run ud login.', mbInformation, MB_OK);
end;

procedure CurStepChanged(Step: TSetupStep);
var P, Dir: String;
begin
  if (Step <> ssPostInstall) or IsSmokeTest then exit;
  ConnectPortal;
  if not WizardIsTaskSelected('addpath') then exit;
  Dir := ExpandConstant('{app}\bin');
  RegQueryStringValue(HKCU, 'Environment', 'Path', P);
  if Pos(';' + Lowercase(Dir) + ';', ';' + Lowercase(P) + ';') = 0 then begin
    if (P <> '') and (Copy(P,Length(P),1) <> ';') then P := P + ';';
    if RegWriteExpandStringValue(HKCU,'Environment','Path',P + Dir) then
      RegWriteStringValue(HKCU,'Software\UltraDimension\Pi','Added',Dir);
  end;
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var P, Dir: String;
begin
  if (Step <> usUninstall) then exit;
  if not RegQueryStringValue(HKCU,'Software\UltraDimension\Pi','Added',Dir) then exit;
  if (Dir <> ExpandConstant('{app}\bin')) then exit;
  if RegQueryStringValue(HKCU,'Environment','Path',P) then begin
    P := ';' + P + ';';
    if StringChangeEx(P,';' + Dir + ';',';',True) > 0 then
      RegWriteExpandStringValue(HKCU,'Environment','Path',Copy(P,2,Length(P)-2));
  end;
  RegDeleteValue(HKCU,'Software\UltraDimension\Pi','Added');
end;
