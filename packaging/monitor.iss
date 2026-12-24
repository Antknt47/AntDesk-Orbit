#ifndef Payload
  #error Supply the monitor payload directory.
#endif
[Setup]
AppId=AntDeskOrbitMonitor
AppName=Orbit Monitor
AppVersion={#AppVersion}
AppPublisher=AntDesk-Orbit
DefaultDirName={autopf}\AntDesk-Orbit\Monitor
UsePreviousAppDir=no
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
PrivilegesRequired=admin
#ifdef SignOrbit
SignTool=Orbit
SignedUninstaller=yes
#endif
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableFinishedPage=yes
DisableWelcomePage=yes
DisableReadyPage=yes
ShowLanguageDialog=no
OutputDir={#ReleaseDir}
OutputBaseFilename=Orbit.Monitor.Setup
UninstallDisplayIcon={app}\Orbit.Monitor.exe
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
RestartApplications=no
MinVersion=10.0

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "zh"; MessagesFile: "compiler:Default.isl"
Name: "ja"; MessagesFile: "compiler:Languages\Japanese.isl"

[LangOptions]
zh.LanguageID=$0804
zh.LanguageName=简体中文

[Messages]
zh.SetupWindowTitle=安装 %1
zh.WizardReady=安装 Orbit Monitor
zh.ButtonInstall=安装(&I)
zh.ButtonCancel=取消
zh.WizardInstalling=正在安装
zh.InstallingLabel=正在安装 Orbit Monitor，请稍候。
zh.ConfirmUninstall=要卸载 %1 并移除自动启动的 Windows 服务吗？
zh.UninstalledAll=已卸载 %1。

[CustomMessages]
en.Driver=Installing the PawnIO hardware sensor driver…
zh.Driver=正在安装 PawnIO 硬件传感器驱动…
ja.Driver=PawnIO ハードウェアセンサードライバーをインストール中…
en.Limited=Some sensors may be unavailable. Check PawnIO in Windows Settings.
zh.Limited=部分传感器可能不可用，请在 Windows 设置中检查 PawnIO。
ja.Limited=一部のセンサーが利用できない場合があります。Windows の設定で PawnIO を確認してください。
en.Reboot=Restart Windows when convenient to finish setting up PawnIO.
zh.Reboot=请在方便时重启 Windows 以完成 PawnIO 安装。
ja.Reboot=PawnIO のインストールを完了するには、後で Windows を再起動してください。

[InstallDelete]
; Remove only the version-specific diagnostic DLL shipped with Orbit Monitor on .NET 8.
Type: files; Name: "{app}\mscordaccore_amd64_amd64_8.0.3426.52217.dll"

[Files]
Source: "{#Payload}\PawnIO_setup.exe"; Flags: dontcopy
Source: "{#Payload}\*.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\Orbit.Monitor.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\Orbit.Monitor.deps.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\Orbit.Monitor.runtimeconfig.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\NOTICE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\THIRD_PARTY_NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion

[Code]
const
  ServiceName = 'AntDeskOrbitMonitor';
  ServiceKey = 'SYSTEM\CurrentControlSet\Services\AntDeskOrbitMonitor';
  MonitorPath = '{autopf}\AntDesk-Orbit\Monitor\Orbit.Monitor.exe';
  ServiceStopped = 1;
  ServiceStopPending = 3;
  ServiceRunning = 4;
  QueryStatus = $0004;
  StartAccess = $0010;
  StopAccess = $0020;
  DeleteAccess = $10000;
type
  TServiceStatus = record
    ServiceType, State, ControlsAccepted, ExitCode, SpecificCode, CheckPoint, WaitHint: Cardinal;
  end;
var
  StartupFailed: Boolean;
  DriverNotice: String;

function OpenManager(Machine, Database: THandle; Access: Cardinal): THandle;
  external 'OpenSCManagerW@advapi32.dll stdcall';
function OpenMonitor(Manager: THandle; Name: String; Access: Cardinal): THandle;
  external 'OpenServiceW@advapi32.dll stdcall';
function CreateMonitor(Manager: THandle; Name, DisplayName: String;
  Access, Kind, StartType, ErrorControl: Cardinal; Binary: String;
  Group, Tag, Dependencies, Account, Password: THandle): THandle;
  external 'CreateServiceW@advapi32.dll stdcall';
function StartMonitor(Service: THandle; ArgCount: Cardinal; Args: THandle): Boolean;
  external 'StartServiceW@advapi32.dll stdcall';
function ControlMonitor(Service: THandle; Command: Cardinal; var Status: TServiceStatus): Boolean;
  external 'ControlService@advapi32.dll stdcall';
function QueryMonitor(Service: THandle; var Status: TServiceStatus): Boolean;
  external 'QueryServiceStatus@advapi32.dll stdcall';
function DeleteMonitor(Service: THandle): Boolean;
  external 'DeleteService@advapi32.dll stdcall';
function CloseHandleSC(Handle: THandle): Boolean;
  external 'CloseServiceHandle@advapi32.dll stdcall';

procedure Fail(Action: String);
var
  Code: Integer;
begin
  Code := DLLGetLastError;
  RaiseException(Action + ': ' + IntToStr(Code) + ' ' + SysErrorMessage(Code));
end;

procedure WaitForState(Service: THandle; Target: Cardinal);
var
  Status: TServiceStatus;
  I: Integer;
begin
  for I := 1 to 150 do begin
    if not QueryMonitor(Service, Status) then Fail('Query service');
    if Status.State = Target then Exit;
    if (Target = ServiceRunning) and (Status.State = ServiceStopped) then
      RaiseException('Orbit Monitor stopped. Windows error ' + IntToStr(Status.ExitCode));
    Sleep(200);
  end;
  RaiseException('Orbit Monitor did not reach the requested state.');
end;

procedure StopExisting(Remove: Boolean);
var
  Manager, Service: THandle;
  Image: String;
  Status: TServiceStatus;
begin
  if not RegKeyExists(HKLM64, ServiceKey) then Exit;
  if not RegQueryStringValue(HKLM64, ServiceKey, 'ImagePath', Image) or
    (CompareText(Image, AddQuotes(ExpandConstant(MonitorPath))) <> 0) then
    RaiseException('The existing service does not belong to this installation.');
  Manager := OpenManager(0, 0, 1);
  if Manager = 0 then Fail('Connect to service manager');
  try
    Service := OpenMonitor(Manager, ServiceName, QueryStatus or StopAccess or DeleteAccess);
    if Service = 0 then Fail('Open service');
    try
      if not QueryMonitor(Service, Status) then Fail('Query service');
      if (Status.State <> ServiceStopped) and (Status.State <> ServiceStopPending) then
        if not ControlMonitor(Service, 1, Status) then Fail('Stop service');
      WaitForState(Service, ServiceStopped);
      if Remove then
        if not DeleteMonitor(Service) then Fail('Remove service');
    finally
      CloseHandleSC(Service);
    end;
  finally
    CloseHandleSC(Manager);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  try
    if CompareText(ExpandConstant('{app}\Orbit.Monitor.exe'), ExpandConstant(MonitorPath)) <> 0 then
      RaiseException('The default Program Files directory is required.');
    StopExisting(False);
  except
    Result := GetExceptionMessage;
  end;
end;

function DriverRunning: Boolean;
var
  Manager, Service: THandle;
  Status: TServiceStatus;
begin
  Result := False;
  Manager := OpenManager(0, 0, 1);
  if Manager = 0 then Exit;
  try
    Service := OpenMonitor(Manager, 'PawnIO', QueryStatus);
    if Service = 0 then Exit;
    try
      if QueryMonitor(Service, Status) then Result := Status.State = ServiceRunning;
    finally
      CloseHandleSC(Service);
    end;
  finally
    CloseHandleSC(Manager);
  end;
end;

procedure EnsureDriver;
var
  Path: String;
  Code: Integer;
  Previous: String;
  StartMode: Cardinal;
begin
  if DriverRunning then begin
    Log('PawnIO already present, preserving shared driver');
    Exit;
  end;
  DriverNotice := CustomMessage('Limited');
  if RegQueryDWordValue(HKLM64, 'SYSTEM\CurrentControlSet\Services\PawnIO', 'Start', StartMode) then
    if StartMode = 4 then begin
      Log('PawnIO disabled, respecting system policy');
      Exit;
    end;
  Previous := WizardForm.StatusLabel.Caption;
  try
    try
      WizardForm.StatusLabel.Caption := CustomMessage('Driver');
      ExtractTemporaryFile('PawnIO_setup.exe');
      Path := ExpandConstant('{tmp}\PawnIO_setup.exe');
      if CompareText(GetSHA256OfFile(Path), '{#PawnHash}') <> 0 then
        RaiseException('PawnIO integrity check failed');
      if not Exec(Path, '-install -silent', ExpandConstant('{tmp}'), SW_HIDE,
          ewWaitUntilTerminated, Code) then begin
        Log('PawnIO launch failed: ' + SysErrorMessage(Code));
        Exit;
      end;
      Log('PawnIO installer exit: ' + IntToStr(Code));
      if Code = 3010 then DriverNotice := CustomMessage('Reboot')
      else if (Code = 0) and DriverRunning then
        DriverNotice := '';
    except
      Log('PawnIO unavailable: ' + GetExceptionMessage);
    end;
  finally
    WizardForm.StatusLabel.Caption := Previous;
  end;
end;

procedure CurStepChanged(Step: TSetupStep);
var
  Manager, Service: THandle;
  Access: Cardinal;
begin
  if Step <> ssPostInstall then Exit;
  StartupFailed := True;
  EnsureDriver;
  Manager := OpenManager(0, 0, 3);
  if Manager = 0 then Fail('Connect to service manager');
  try
    Access := QueryStatus or StartAccess;
    if RegKeyExists(HKLM64, ServiceKey) then
      Service := OpenMonitor(Manager, ServiceName, Access)
    else
      Service := CreateMonitor(Manager, ServiceName, 'AntDesk-Orbit Monitor',
        Access, $10, 2, 1, AddQuotes(ExpandConstant(MonitorPath)), 0, 0, 0, 0, 0);
    if Service = 0 then Fail('Register Orbit Monitor');
    try
      if not StartMonitor(Service, 0, 0) then Fail('Start Orbit Monitor');
      WaitForState(Service, ServiceRunning);
      Sleep(1200);
      WaitForState(Service, ServiceRunning);
      StartupFailed := False;
      Log('Orbit Monitor service running');
      if DriverNotice <> '' then begin
        Log(DriverNotice);
        if not WizardSilent then MsgBox(DriverNotice, mbInformation, MB_OK);
      end;
    finally
      CloseHandleSC(Service);
    end;
  finally
    CloseHandleSC(Manager);
  end;
end;

function GetCustomSetupExitCode: Integer;
begin
  if StartupFailed then Result := 10 else Result := 0;
end;

function InitializeUninstall: Boolean;
begin
  Result := False;
  try
    if CompareText(ExpandConstant('{app}\Orbit.Monitor.exe'), ExpandConstant(MonitorPath)) <> 0 then Exit;
    Result := True;
  except
    Log(GetExceptionMessage);
  end;
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usUninstall then StopExisting(True);
end;
