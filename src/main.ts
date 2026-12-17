import './theme.css';
import './style.css';
import { openCourseScreen } from './ui/course/courseScreen';
import { createUploadPanel } from './ui/upload/uploadPanel';
import { openPairScreen } from './ui/versus/pairScreen';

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
    onStart: (picked, all) => {
      if (picked.length > 2) {
        // ponytail: three and four come with the next screen; until then the panel says so.
        panel.querySelector('.up-note')!.textContent =
          '세 개부터는 다음 작업에서 연결해요. 지금은 두 개까지 비교할 수 있어요.';
      } else if (picked.length === 2) {
        openPairScreen(root, [picked[0], picked[1]]);
      } else {
        const course = openCourseScreen(root, picked[0], {
          records: all,
          // On top of the course, so going back from the comparison leads there.
          onCompare: ([one, other]) =>
            openPairScreen(course.element, [one, other], { backTo: '코스' }),
        });
      }
    },
  });
  screen.append(panel);
  root.replaceChildren(screen);
}
