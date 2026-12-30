#ifndef AppVersion
  #error Give the version: ISCC /DAppVersion=1.2.3 scripts\installer.iss
#endif
#ifndef SourceDir
  #define SourceDir "..\build\cep\com.artofufuk.ductus"
#endif
#ifndef OutputDir
  #define OutputDir "..\build\release"
#endif

[Setup]
AppId={{8D6B4A32-5C91-4E2F-9A74-1F3C8E5D20B1}
AppName=Ductus
AppVersion={#AppVersion}
VersionInfoVersion={#AppVersion}
AppPublisher=M. Ufuk Korkusuz
AppPublisherURL=https://github.com/artofufuk/ductus
AppSupportURL=https://github.com/artofufuk/ductus/issues
AppUpdatesURL=https://github.com/artofufuk/ductus/releases/latest
PrivilegesRequired=lowest
DefaultDirName={userappdata}\Adobe\CEP\extensions\com.artofufuk.ductus
DisableDirPage=yes
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename=Ductus-Windows
MinVersion=10.0
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=Ductus

[InstallDelete]
Type: filesandordirs; Name: "{app}\*"
Type: filesandordirs; Name: "{localappdata}\Temp\cep_cache\*_com.artofufuk.ductus.*"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

; Illustrator loads panels without a developer certificate only with CEP's debug
; mode on. It stays on when Ductus is removed: other panels may need it, too.
[Registry]
Root: HKCU; Subkey: "Software\Adobe\CSXS.10"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"
Root: HKCU; Subkey: "Software\Adobe\CSXS.11"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"
Root: HKCU; Subkey: "Software\Adobe\CSXS.12"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"
Root: HKCU; Subkey: "Software\Adobe\CSXS.13"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"
Root: HKCU; Subkey: "Software\Adobe\CSXS.14"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"
Root: HKCU; Subkey: "Software\Adobe\CSXS.15"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"
Root: HKCU; Subkey: "Software\Adobe\CSXS.16"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"
Root: HKCU; Subkey: "Software\Adobe\CSXS.17"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Messages]
FinishedLabel=Ductus has been installed.%n%nRestart Adobe Illustrator and open Window > Extensions > Ductus.
