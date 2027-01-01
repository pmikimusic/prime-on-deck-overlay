; Prime On Deck Overlay — Windows Setup Installer Script (Inno Setup 6)

#define MyAppName "Prime On Deck Overlay"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "Prime On Deck"
#define MyAppExeName "PrimeOnDeckOverlay.exe"

[Setup]
AppId={{8E9A7B2C-4F1D-4A3E-9C65-7B1F2E3D4A50}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\dist\release
OutputBaseFilename=PrimeOnDeckOverlay-Setup-{#MyAppVersion}
SetupIconFile=app-icon.ico
UninstallDisplayIcon={app}\app-icon.ico
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &Desktop shortcut"; GroupDescription: "Additional shortcuts:"
Name: "firewallrule"; Description: "Allow StageLinQ discovery through Windows Firewall (Private networks, UDP 51337)"; GroupDescription: "Network setup:"

[Files]
Source: "..\dist\release\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "app-icon.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app-icon.ico"; Comment: "Launch Prime On Deck Overlay for Denon Prime 4+"
Name: "{group}\{#MyAppName} (Virtual Simulator)"; Filename: "{app}\{#MyAppExeName}"; Parameters: "--sim"; IconFilename: "{app}\app-icon.ico"; Comment: "Test themes and transitions without hardware"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app-icon.ico"; Tasks: desktopicon

[Run]
; Add Windows Firewall rules for Denon StageLinQ (Private networks)
Filename: "netsh.exe"; Parameters: "advfirewall firewall add rule name=""Prime On Deck Overlay"" dir=in action=allow program=""{app}\{#MyAppExeName}"" enable=yes profile=private"; Flags: runhidden; Tasks: firewallrule
Filename: "netsh.exe"; Parameters: "advfirewall firewall add rule name=""Prime On Deck Overlay (StageLinQ UDP 51337)"" dir=in action=allow protocol=UDP localport=51337 enable=yes profile=private"; Flags: runhidden; Tasks: firewallrule
; Offer to launch immediately after install
Filename: "{app}\{#MyAppExeName}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Prime On Deck Overlay"""; Flags: runhidden; RunOnceId: "RemoveAppFirewallRule"
Filename: "netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Prime On Deck Overlay (StageLinQ UDP 51337)"""; Flags: runhidden; RunOnceId: "RemoveUdpFirewallRule"
