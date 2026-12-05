import './style.css';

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
  </main>
`;
