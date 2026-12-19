import './theme.css';
import './style.css';
import { createUploadPanel } from './ui/upload/uploadPanel';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('앱을 표시할 요소를 찾을 수 없습니다.');
}

app.innerHTML = `
  <main class="start-screen">
    <h1>Sorpasso</h1>
    <p class="description">과거의 나를 추월하다.</p>
    <p class="intro">러닝 기록을 올리면 어디서 어떻게 달렸는지 보여 주고, 지난 나와 나란히 달리게 해요.</p>
    <button type="button" class="start-button btn-main">내 기록 올리기</button>
  </main>
`;
app
  .querySelector('.start-button')
  ?.addEventListener('click', () => showUploadScreen(app));

function showUploadScreen(root: HTMLElement): void {
  const screen = document.createElement('main');
  screen.className = 'upload-screen';
  // A file dropped beside the list would make the browser open it and lose the uploaded records.
  screen.addEventListener('dragover', (event) => event.preventDefault());
  screen.addEventListener('drop', (event) => event.preventDefault());
  const panel = createUploadPanel({
    // ponytail: placeholder until the course and comparison screens land; then hand the picked records to them.
    onStart: () => {
      panel.querySelector('.up-note')!.textContent =
        '코스와 비교 화면은 다음 작업에서 연결해요.';
    },
  });
  screen.append(panel);
  root.replaceChildren(screen);
}
