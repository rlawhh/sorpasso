import './style.css';
import { createUploadPanel } from './ui/upload/uploadPanel';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('앱을 표시할 요소를 찾을 수 없습니다.');
}

app.innerHTML = `
  <main class="start-screen">
    <p class="eyebrow">Overtake My Past</p>
    <h1>Sorpasso</h1>
    <p class="description">과거의 나를 추월하다.</p>
    <p class="intro">러닝 기록을 함께 달리는 3D 분신으로 비교합니다.</p>
    <button type="button" class="start-button">내 기록 올리기</button>
  </main>
`;
app
  .querySelector('.start-button')
  ?.addEventListener('click', () => showUploadScreen(app));

function showUploadScreen(root: HTMLElement): void {
  const screen = document.createElement('div');
  screen.className = 'upload-screen';
  // A file dropped beside the panel would make the browser open it and lose the uploaded records.
  screen.addEventListener('dragover', (event) => event.preventDefault());
  screen.addEventListener('drop', (event) => event.preventDefault());
  screen.append(createUploadPanel());
  root.replaceChildren(screen);
}
