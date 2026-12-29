# Included desktop components

Sarnix UI, host and voice bridge source are in resources/app. No third-party music is included.

- Electron 45.8.2: https://github.com/electron/electron — MIT. The original LICENSE and LICENSES.chromium.html are retained in the application folder. The unmodified Electron runtime is named SarnixCore.exe.
- Vosk API 0.3.45: https://github.com/alphacep/vosk-api — Apache-2.0. Copyright Alpha Cephei Inc. Its license is in licenses/Vosk-APACHE-2.0.txt. Upstream Windows binary: https://pypi.org/project/vosk/0.3.45/ . The engine includes GCC/libstdc++/winpthreads runtime libraries; applicable GNU runtime library exceptions and upstream source information: https://gcc.gnu.org/onlinedocs/libstdc++/manual/license.html and https://www.mingw-w64.org/ .
- Persian model vosk-model-small-fa-0.42: https://alphacephei.com/vosk/models — Apache-2.0 according to the upstream model listing. Its original README and model files are retained in voice/model-fa.
- eSpeak NG 1.52.0: https://github.com/espeak-ng/espeak-ng/tree/1.52.0 — GPL-3.0-or-later. Used as a separate, unmodified executable. License: licenses/eSpeak-GPL-3.0.txt. Corresponding upstream source, including build instructions, is supplied in licenses/espeak-ng-source-1.52.0.tar.gz. Source download: https://github.com/espeak-ng/espeak-ng/archive/refs/tags/1.52.0.tar.gz .

The speech models and speech synthesizer run locally. Only user requests and permitted tool content go to the configured AI endpoint. Google OAuth/Gmail traffic goes directly to Google.
