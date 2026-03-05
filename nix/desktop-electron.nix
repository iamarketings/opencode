{
  lib,
  stdenv,
  bun,
  nodejs,
  electron_40,
  makeWrapper,
  writableTmpDirAsHomeHook,
  opencode,
}:
let
  electron = electron_40;
in
stdenv.mkDerivation (finalAttrs: {
  pname = "opencode-electron";
  inherit (opencode) version src node_modules;

  nativeBuildInputs = [
    bun
    nodejs
    makeWrapper
    writableTmpDirAsHomeHook
  ];

  env.ELECTRON_SKIP_BINARY_DOWNLOAD = "1";

  # https://github.com/electron/electron/issues/31121
  postPatch = lib.optionalString stdenv.isLinux ''
    BASE_PATH=packages/desktop-electron
    FILES=(src/main/cli.ts src/main/windows.ts)
    for file in "''${FILES[@]}"; do
      substituteInPlace $BASE_PATH/$file \
        --replace-fail "process.resourcesPath" "'$out/opt/opencode-electron/resources'"
    done
  '';

  preBuild = ''
    cp -r "${electron.dist}" $HOME/.electron-dist
    chmod -R u+w $HOME/.electron-dist

    cp -R ${finalAttrs.node_modules}/. .
    patchShebangs node_modules
    patchShebangs packages/desktop-electron/node_modules

    cp ${lib.getExe opencode} packages/desktop-electron/resources/opencode-cli
  '';

  buildPhase = ''
    runHook preBuild

    cd packages/desktop-electron

    bun run build
    npx electron-builder --dir \
      --config electron-builder.config.ts \
      --config.mac.identity=null \
      --config.electronDist="$HOME/.electron-dist"

    runHook postBuild
  '';

  installPhase =
    ''
      runHook preInstall
    ''
    + lib.optionalString stdenv.hostPlatform.isDarwin ''
      mkdir -p $out/Applications
      mv dist/mac*/*.app $out/Applications
      makeWrapper "$out/Applications/OpenCode Dev.app/Contents/MacOS/OpenCode Dev" $out/bin/opencode-electron
    ''
    + lib.optionalString stdenv.hostPlatform.isLinux ''
      mkdir -p $out/opt/opencode-electron
      cp -r dist/linux*-unpacked/{resources,LICENSE*} $out/opt/opencode-electron
      makeWrapper ${lib.getExe electron} $out/bin/opencode-electron \
        --inherit-argv0 \
        --set ELECTRON_FORCE_IS_PACKAGED 1 \
        --add-flags $out/opt/opencode-electron/resources/app.asar \
        --add-flags "\''${NIXOS_OZONE_WL:+\''${WAYLAND_DISPLAY:+--ozone-platform-hint=auto --enable-features=WaylandWindowDecorations --enable-wayland-ime=true}}"
    ''
    + ''
      runHook postInstall
    '';

  meta = {
    description = "OpenCode Electron Desktop App";
    mainProgram = "opencode-electron";
    inherit (opencode.meta) homepage license platforms;
  };
})
