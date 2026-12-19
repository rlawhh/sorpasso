# sorpasso
3D Running Replay &amp; Race Comparison Web App

## 로컬 실행

Node.js 22에서 다음 명령으로 실행할 수 있습니다.

```sh
npm ci
npm run dev
```

## GitHub Pages 배포

1. GitHub 저장소의 **Settings → Pages → Build and deployment → Source**에서 **GitHub Actions**를 선택합니다.
2. `.github/workflows/pages.yml`이 `main`에 병합되면 이후 `main` 변경마다 자동으로 빌드하고 배포합니다. **Actions → Deploy Sorpasso to GitHub Pages**에서 실행 상태를 확인하거나 `main`을 대상으로 수동 실행할 수 있습니다.
3. 첫 배포가 성공하면 해당 워크플로의 `github-pages` 환경에 표시되는 주소로 접속합니다. 이 저장소의 기본 프로젝트 사이트 주소는 `https://rlawhh.github.io/sorpasso/`입니다.

워크플로는 Pages의 설정 경로에 맞춰 Vite 빌드 경로를 지정하고 `dist`만 공개합니다. 로컬에서 프로젝트 사이트 빌드를 검사하려면 다음 명령을 사용합니다.

```sh
npm run build -- --base=/sorpasso/
npm run preview -- --base=/sorpasso/
```

개인 러닝 파일은 공개 저장소나 `public/`에 복사하지 않습니다.
