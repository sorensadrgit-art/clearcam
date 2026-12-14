# ClearCam Wide for Android

Experimental standalone companion for ARM64 Android 11 or newer. The browser version cannot grant itself access to lenses that Chrome does not expose. This app queries Android Camera2 directly, starts on the front camera, chooses the camera on each side with the widest reported zoom range and requests 0.6× when supported. The number above the image comes from the capture result. A requested ratio does not guarantee a specific physical lens.

Grant camera access, prop the phone upright, then compare 1× with the wide button from the same position. The front camera starts at its widest supported setting, which may be 1×. Flip selects the rear camera for 0.6× when available. If the hip is outside the frame, arm tilt relative to screen vertical appears separately from shoulder elevation. Stop closes the activity.

The overlay uses MoveNet SinglePose Lightning. Angles are 2D projections. Hip bend uses the shoulder, hip and knee. Shoulder elevation uses elbow, shoulder and hip. A dash indicates an unavailable measurement. Full body requires the nose and both shoulders, elbows, wrists, hips, knees and ankles above the model score threshold. Camera and inference run locally with no network permission. The debug build emits aggregate counts, not images. It has no recording, exercise scoring or clinical qualification.

## Local debug build

Use JDK 17, Android platform 35 and build tools 35.0.0 with ANDROID_HOME set. From this directory run

    python build.py /path/to/empty-output
    adb install /path/to/empty-output/ClearCamWide.apk

Use a private local output directory outside the repository. The script generates a debug key there. Keep that directory to sign future updates. The script verifies downloaded artifacts by digest and runs PoseTest before packaging.

Sources include [MoveNet Lightning](https://www.kaggle.com/models/google/movenet/tfLite/singlepose-lightning-tflite-float16/1) and TensorFlow Lite 2.16.1. This is a separate debug package org.kinelab.motionwide and does not replace the existing Android app.
