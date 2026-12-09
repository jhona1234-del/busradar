#!/usr/bin/env python3
import hashlib
import json
import os
import shutil
import subprocess
import sys
import zipfile

VERSION_CODE = 38
VERSION_NAME = "2.7.0"
MIN_SHELL_CODE = 38

WORKSPACE = os.path.dirname(os.path.abspath(__file__))
IS_WIN = os.name == "nt"
DEFAULT_WIN_SDK = r"C:\Users\Jhonatan\AppData\Local\Android\Sdk"
SDK_DIR = (
    os.environ.get("ANDROID_HOME")
    or os.environ.get("ANDROID_SDK_ROOT")
    or (DEFAULT_WIN_SDK if IS_WIN else os.path.expanduser("~/Android/Sdk"))
)
BUILD_TOOLS_DIR = os.path.join(SDK_DIR, "build-tools", "34.0.0")
EXE = ".exe" if IS_WIN else ""
BAT = ".bat" if IS_WIN else ""
AAPT = os.path.join(BUILD_TOOLS_DIR, f"aapt{EXE}")
AAPT2 = os.path.join(BUILD_TOOLS_DIR, f"aapt2{EXE}")
D8 = os.path.join(BUILD_TOOLS_DIR, f"d8{BAT}")
ZIPALIGN = os.path.join(BUILD_TOOLS_DIR, f"zipalign{EXE}")
APKSIGNER = os.path.join(BUILD_TOOLS_DIR, f"apksigner{BAT}")
PLATFORM_JAR = os.path.join(SDK_DIR, "platforms", "android-34", "android.jar")

ANDROID_SRC_DIR = os.path.join(WORKSPACE, "android_src", "com", "busradar")
STATIC_DIR = os.path.join(WORKSPACE, "static")

BUILD_DIR = os.path.join(WORKSPACE, "build")
SRC_DIR = os.path.join(BUILD_DIR, "src")
GEN_DIR = os.path.join(BUILD_DIR, "gen")
OBJ_DIR = os.path.join(BUILD_DIR, "obj")
RES_DIR = os.path.join(BUILD_DIR, "res")
ASSETS_DIR = os.path.join(BUILD_DIR, "assets")
FINAL_APK = os.path.join(WORKSPACE, "BusRadar.apk")
FINAL_BUNDLE = os.path.join(WORKSPACE, "web-bundle.zip")

print("=========================================")
print(f"  Compilando BusRadar.apk v{VERSION_NAME} (Build {VERSION_CODE})")
print("=========================================")

# Clean build directory
shutil.rmtree(BUILD_DIR, ignore_errors=True)
for d in [
    SRC_DIR,
    GEN_DIR,
    OBJ_DIR,
    RES_DIR,
    os.path.join(RES_DIR, "values"),
    os.path.join(RES_DIR, "xml"),
    ASSETS_DIR,
]:
    os.makedirs(d, exist_ok=True)

# 0. Validate static/changelog.json -> generate static/changelog.js & release_notes.md BEFORE copying static/
changelog_json_path = os.path.join(STATIC_DIR, "changelog.json")
with open(changelog_json_path, "r", encoding="utf-8") as cf:
    changelog_data = json.load(cf)

if not changelog_data or changelog_data[0].get("version") != VERSION_NAME:
    raise RuntimeError(
        f"static/changelog.json precisa ter a versão '{VERSION_NAME}' no primeiro item (encontrado: {changelog_data[0].get('version') if changelog_data else 'vazio'})."
    )

changelog_js_path = os.path.join(STATIC_DIR, "changelog.js")
with open(changelog_js_path, "w", encoding="utf-8") as cjf:
    cjf.write("window.BUSRADAR_CHANGELOG = " + json.dumps(changelog_data, ensure_ascii=False, indent=2) + ";\n")

current_notes = changelog_data[0].get("notes", [])
release_notes_path = os.path.join(WORKSPACE, "release_notes.md")
with open(release_notes_path, "w", encoding="utf-8") as rnf:
    rnf.write(f"## BusRadar v{VERSION_NAME}\n\n")
    for note in current_notes:
        rnf.write(f"- {note}\n")

print(f"[0/7] Changelog validado (v{VERSION_NAME}) -> changelog.js e release_notes.md gerados")

# 1. Copy web assets to APK assets/
for root, _, files in os.walk(STATIC_DIR):
    rel_path = os.path.relpath(root, STATIC_DIR)
    target_dir = os.path.join(ASSETS_DIR, rel_path) if rel_path != "." else ASSETS_DIR
    os.makedirs(target_dir, exist_ok=True)
    for f in files:
        if not f.endswith(".apk") and not f.endswith(".zip"):
            shutil.copy2(os.path.join(root, f), os.path.join(target_dir, f))

# Generate Multi-Density Launcher Icons
from PIL import Image

icon_src = os.path.join(STATIC_DIR, "icon.png")
if os.path.exists(icon_src):
    base_img = Image.open(icon_src)
    densities = {
        "mipmap-mdpi": 48,
        "mipmap-hdpi": 72,
        "mipmap-xhdpi": 96,
        "mipmap-xxhdpi": 144,
        "mipmap-xxxhdpi": 192,
    }
    for folder, px in densities.items():
        target_f = os.path.join(RES_DIR, folder)
        os.makedirs(target_f, exist_ok=True)
        resized = base_img.resize((px, px), Image.Resampling.LANCZOS)
        resized.save(os.path.join(target_f, "ic_launcher.png"), "PNG")
        resized.save(os.path.join(target_f, "ic_launcher_round.png"), "PNG")
    print("[1/7] Ícones multi-densidade gerados (MDPI a XXXHDPI)")
else:
    print("[1/7] Aviso: icon.png não encontrado!")

print(f"[1/7] Assets preparados ({len(os.listdir(ASSETS_DIR))} itens)")

# 2. network_security_config.xml (HTTPS padrão + exceção estrita para API SIU)
net_sec_config = """<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="true">siumobile.com.br</domain>
    </domain-config>
</network-security-config>"""
with open(os.path.join(RES_DIR, "xml", "network_security_config.xml"), "w", encoding="utf-8") as f:
    f.write(net_sec_config)

# 3. AndroidManifest.xml (Casca limpa: WebView + GPS + Notificações + OTA Web-Bundle)
manifest_content = f"""<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.busradar"
    android:versionCode="{VERSION_CODE}"
    android:versionName="{VERSION_NAME}">

    <uses-sdk
        android:minSdkVersion="26"
        android:targetSdkVersion="34" />

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.VIBRATE" />

    <application
        android:label="BusRadar"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:hardwareAccelerated="true"
        android:largeHeap="true"
        android:networkSecurityConfig="@xml/network_security_config"
        android:hasCode="true"
        android:theme="@android:style/Theme.NoTitleBar">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:hardwareAccelerated="true"
            android:configChanges="orientation|screenSize|keyboardHidden">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>"""

with open(os.path.join(BUILD_DIR, "AndroidManifest.xml"), "w", encoding="utf-8") as f:
    f.write(manifest_content)

with open(os.path.join(RES_DIR, "values", "strings.xml"), "w", encoding="utf-8") as f:
    f.write('<resources><string name="app_name">BusRadar</string></resources>')

# 4. Copy Java sources from android_src/com/busradar/*.java replacing placeholders
pkg_dir = os.path.join(SRC_DIR, "com", "busradar")
os.makedirs(pkg_dir, exist_ok=True)
java_sources = []
for fname in sorted(os.listdir(ANDROID_SRC_DIR)):
    if fname.endswith(".java"):
        src_path = os.path.join(ANDROID_SRC_DIR, fname)
        dst_path = os.path.join(pkg_dir, fname)
        with open(src_path, "r", encoding="utf-8") as jf:
            jcode = jf.read()
        jcode = jcode.replace("__VERSION_CODE__", str(VERSION_CODE)).replace("__VERSION_NAME__", VERSION_NAME)
        with open(dst_path, "w", encoding="utf-8") as jout:
            jout.write(jcode)
        java_sources.append(dst_path)

print(f"[2/7] Código Java ({len(java_sources)} arquivos) e Manifesto preparados")

# 5. Compile resources with aapt2
res_zip = os.path.join(BUILD_DIR, "res.zip")
subprocess.run([AAPT2, "compile", "--dir", RES_DIR, "-o", res_zip], check=True, stdout=subprocess.DEVNULL)

unaligned_apk = os.path.join(BUILD_DIR, "unaligned.apk")
cmd_aapt2_link = [
    AAPT2, "link",
    "-I", PLATFORM_JAR,
    "--manifest", os.path.join(BUILD_DIR, "AndroidManifest.xml"),
    "--java", GEN_DIR,
    "-o", unaligned_apk,
    "-A", ASSETS_DIR,
    res_zip
]
subprocess.run(cmd_aapt2_link, check=True, stdout=subprocess.DEVNULL)
print("[3/7] Recursos e assets vinculados (AAPT2)")

# 6. Javac
r_java = os.path.join(GEN_DIR, "com", "busradar", "R.java")
sources = list(java_sources)
if os.path.exists(r_java):
    sources.append(r_java)

cmd_javac = [
    "javac",
    "-encoding", "UTF-8",
    "-source", "1.8",
    "-target", "1.8",
    "-bootclasspath", PLATFORM_JAR,
    "-d", OBJ_DIR,
] + sources
subprocess.run(cmd_javac, check=True, stdout=subprocess.DEVNULL)
print("[4/7] Código Java compilado (Javac)")

# 7. D8 Dexing (com min-api 26)
class_files = []
for root, _, files in os.walk(OBJ_DIR):
    for fl in files:
        if fl.endswith(".class"):
            class_files.append(os.path.join(root, fl))

cmd_d8 = [D8, "--min-api", "26", "--lib", PLATFORM_JAR, "--output", BUILD_DIR] + class_files
subprocess.run(cmd_d8, shell=IS_WIN, check=True, stdout=subprocess.DEVNULL)

subprocess.run([AAPT, "add", unaligned_apk, "classes.dex"], cwd=BUILD_DIR, check=True, stdout=subprocess.DEVNULL)
print("[5/7] Bytecode DEX gerado e inserido com aapt (D8)")

# 8. Zipalign
aligned_apk = os.path.join(BUILD_DIR, "aligned.apk")
subprocess.run([ZIPALIGN, "-p", "-f", "4", unaligned_apk, aligned_apk], check=True)
print("[6/7] Alinhamento 4-byte verificado (Zipalign)")

# 9. Keystore & Signing (Credenciais lidas de variáveis de ambiente ou .env.keystore local)
env_file = os.path.join(WORKSPACE, ".env.keystore")
if os.path.exists(env_file):
    with open(env_file, "r", encoding="utf-8") as ef:
        for line in ef:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())

ks_alias = os.environ.get("KEYSTORE_ALIAS")
ks_pass = os.environ.get("KEYSTORE_PASS")
key_pass = os.environ.get("KEY_PASS") or ks_pass
keystore_path = os.path.join(WORKSPACE, "release.keystore")

if not ks_alias or not ks_pass:
    if os.path.exists(keystore_path):
        raise RuntimeError("KEYSTORE_ALIAS e KEYSTORE_PASS são obrigatórios para assinar com release.keystore existente.")
    ks_alias = "busradardev"
    ks_pass = "devtemp1234"
    key_pass = "devtemp1234"
    keystore_path = os.path.join(BUILD_DIR, "debug-temp.keystore")

if not os.path.exists(keystore_path):
    print("Gerando chave criptográfica...")
    cmd_keytool = [
        "keytool", "-genkey", "-v",
        "-keystore", keystore_path,
        "-alias", ks_alias,
        "-storepass", ks_pass,
        "-keypass", key_pass,
        "-keyalg", "RSA",
        "-keysize", "2048",
        "-validity", "10000",
        "-dname", "CN=BusRadar Enterprise,O=BusRadar,C=BR"
    ]
    subprocess.run(cmd_keytool, check=True, stdout=subprocess.DEVNULL)

cmd_apksigner = [
    APKSIGNER, "sign",
    "--v1-signing-enabled", "true",
    "--v2-signing-enabled", "true",
    "--v3-signing-enabled", "true",
    "--ks", keystore_path,
    "--ks-pass", f"pass:{ks_pass}",
    "--key-pass", f"pass:{key_pass}",
    "--ks-key-alias", ks_alias,
    "--out", FINAL_APK,
    aligned_apk
]
subprocess.run(cmd_apksigner, shell=IS_WIN, check=True, stdout=subprocess.DEVNULL)

# Package OTA web-bundle.zip & compute SHA-256
with zipfile.ZipFile(FINAL_BUNDLE, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for root, _, files in os.walk(ASSETS_DIR):
        for fname in sorted(files):
            if fname in ("version.json", "BusRadar.apk", "web-bundle.zip"):
                continue
            full_path = os.path.join(root, fname)
            rel_path = os.path.relpath(full_path, ASSETS_DIR).replace("\\", "/")
            zf.write(full_path, rel_path)

with open(FINAL_BUNDLE, "rb") as bf:
    bundle_sha256 = hashlib.sha256(bf.read()).hexdigest()

# Copy APK to static/ and write version.json manifest
shutil.copy2(FINAL_APK, os.path.join(STATIC_DIR, "BusRadar.apk"))
version_meta = {
    "versionCode": VERSION_CODE,
    "versionName": VERSION_NAME,
    "minShellCode": MIN_SHELL_CODE,
    "bundleName": "web-bundle.zip",
    "bundleSha256": bundle_sha256,
    "apkName": "BusRadar.apk",
}
for v_path in [os.path.join(WORKSPACE, "version.json"), os.path.join(STATIC_DIR, "version.json")]:
    with open(v_path, "w", encoding="utf-8") as vf:
        json.dump(version_meta, vf, indent=2)

print("[7/7] APK assinado e web-bundle.zip gerados com sucesso!")
print("=========================================")
print(f"  [+] APK PRONTO: {FINAL_APK} ({os.path.getsize(FINAL_APK) / 1024:.1f} KB)")
print(f"  [+] OTA BUNDLE: {FINAL_BUNDLE} ({os.path.getsize(FINAL_BUNDLE) / 1024:.1f} KB)")
print(f"  [+] Versão:     v{VERSION_NAME} (Build {VERSION_CODE} • minShell {MIN_SHELL_CODE})")
print("=========================================")

if "--install" in sys.argv:
    adb_exe = os.path.join(SDK_DIR, "platform-tools", f"adb{EXE}")
    if not os.path.exists(adb_exe):
        adb_exe = shutil.which("adb") or "adb"
    print("[+] Enviando BusRadar.apk silenciosamente via ADB...")
    res = subprocess.run([adb_exe, "install", "-r", "-d", FINAL_APK], capture_output=True, text=True)
    print(res.stdout.strip() or res.stderr.strip())
