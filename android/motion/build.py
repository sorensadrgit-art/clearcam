"""Build a local ARM64 debug APK with JDK 17 and Android SDK build tools 35."""
import hashlib
import io
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import urllib.request
import zipfile

src = Path(__file__).resolve().parent
out = Path(sys.argv[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
sdk = Path(os.environ.get('ANDROID_HOME', '.'))
tools = Path(os.environ.get('BUILD_TOOLS', sdk / 'build-tools/35.0.0'))
platform = Path(os.environ.get('ANDROID_JAR', sdk / 'platforms/android-35/android.jar'))
windows = os.name == 'nt'


def run(*args):
    subprocess.run(list(map(str, args)), cwd=out, check=True)


def artifact(name, digest):
    p = out / (name + '.bin')
    if not p.exists():
        if name == 'model':
            url = 'https://www.kaggle.com/api/v1/models/google/movenet/tfLite/singlepose-lightning-tflite-float16/1/download'
        else:
            url = f'https://repo.maven.apache.org/maven2/org/tensorflow/{name}/2.16.1/{name}-2.16.1.aar'
        with urllib.request.urlopen(url, timeout=120) as response:
            data = response.read()
        if name == 'model':
            with tarfile.open(fileobj=io.BytesIO(data)) as archive:
                data = archive.extractfile('4.tflite').read()
        p.write_bytes(data)
    if hashlib.sha256(p.read_bytes()).hexdigest() != digest:
        raise ValueError(f'Unexpected {name} digest')
    return p


lite = artifact('tensorflow-lite', '34b065817e294e7dd3569504e8b9454938ceae453b6a459da54d5f6e45d3c94e')
api = artifact('tensorflow-lite-api', '885b95bc9e47a4aa5cf8e71523aed9b05e397cfef1ea09773f13fea8b649fcee')
model = artifact('model', '0fac2226112d0371903ca86e3853cec24ef603a0b2f96f589b180f0ebdd135ab')
jars = []
for aar in (lite, api):
    jar = aar.with_suffix('.jar')
    jar.write_bytes(zipfile.ZipFile(aar).read('classes.jar'))
    jars.append(jar)
run('javac', '-encoding', 'UTF-8', '--release', '17', '-d', out, src/'Pose.java', src/'PoseTest.java')
run('java', '-cp', out, 'org.kinelab.motionwide.PoseTest')
run('javac', '-encoding', 'UTF-8', '--release', '17', '-classpath', os.pathsep.join(map(str,[platform,*jars])),
    '-d', out, src/'Pose.java', src/'MotionActivity.java')
classes = [f for f in (out/'org/kinelab/motionwide').glob('*.class') if f.name != 'PoseTest.class']
run(tools/('d8.bat' if windows else 'd8'), '--min-api', 30, '--lib', platform,
    '--output', out, *classes, *jars)
run(tools/('aapt2.exe' if windows else 'aapt2'), 'link', '-I', platform, '--manifest', src/'AndroidManifest.xml',
    '-o', 'unsigned.apk')
with zipfile.ZipFile(out/'unsigned.apk', 'a', zipfile.ZIP_DEFLATED) as apk:
    apk.write(out/'classes.dex', 'classes.dex')
    apk.write(model, 'assets/pose.tflite')
    with zipfile.ZipFile(lite) as aar:
        apk.writestr('lib/arm64-v8a/libtensorflowlite_jni.so', aar.read('jni/arm64-v8a/libtensorflowlite_jni.so'))
        apk.writestr('assets/TFLite-LICENSE', aar.read('LICENSE'))
run(tools/('zipalign.exe' if windows else 'zipalign'), '-f', '4', 'unsigned.apk', 'aligned.apk')
key = out/'debug.keystore'
if not key.exists():
    run('keytool', '-genkeypair', '-alias', 'androiddebugkey', '-keyalg', 'RSA', '-validity', 3650,
        '-keystore', key, '-storepass', 'android', '-keypass', 'android', '-dname', 'CN=Android Debug')
signer = tools/('apksigner.bat' if windows else 'apksigner')
run(signer, 'sign', '--ks', key, '--ks-pass', 'pass:android', '--out', 'ClearCamWide.apk', 'aligned.apk')
run(signer, 'verify', 'ClearCamWide.apk')
