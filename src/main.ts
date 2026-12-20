import './theme.css';
import './style.css';
import { openBattleScreen } from './ui/battle/battleScreen';
import { createLineupPanel } from './ui/battle/lineupPanel';
import { openCourseScreen } from './ui/course/courseScreen';
import { RunStorage } from './store/runStorage';
import { createUploadPanel } from './ui/upload/uploadPanel';
import { openGroupScreen } from './ui/versus/groupScreen';
import { openPairScreen } from './ui/versus/pairScreen';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('앱을 표시할 요소를 찾을 수 없습니다.');
}

const root = app;

function showStartScreen(): void {
  root.innerHTML = `
    <main class="start-screen">
      <h1>Sorpasso</h1>
      <p class="description">과거의 나를 추월하다.</p>
      <p class="intro">러닝 기록을 올리면 어디서 어떻게 달렸는지 보여 주고, 지난 나와 나란히 달리게 해요. 친구 기록을 받으면 같이 달려 볼 수도 있어요.</p>
      <div class="start-actions">
        <button type="button" class="start-button btn-main">내 기록 올리기</button>
        <button type="button" class="battle-button btn-line">친구와 대결하기</button>
      </div>
    </main>
  `;
  root
    .querySelector('.start-button')
    ?.addEventListener('click', () => showUploadScreen(root));
  root
    .querySelector('.battle-button')
    ?.addEventListener('click', () => showLineupScreen(root));
}
showStartScreen();

/** A file dropped beside a list would make the browser open it and lose what was uploaded. */
function keepDropsOut(screen: HTMLElement): void {
  screen.addEventListener('dragover', (event) => event.preventDefault());
  screen.addEventListener('drop', (event) => event.preventDefault());
}

function showLineupScreen(root: HTMLElement): void {
  const screen = document.createElement('main');
  screen.className = 'upload-screen';
  keepDropsOut(screen);
  screen.append(
    createLineupPanel({
      storage: new RunStorage(),
      backTo: '처음으로',
      onBack: showStartScreen,
      onStart: (entrants) => openBattleScreen(root, entrants),
    }),
  );
  root.replaceChildren(screen);
}

function showUploadScreen(root: HTMLElement): void {
  const screen = document.createElement('main');
  screen.className = 'upload-screen';
  keepDropsOut(screen);
  const panel = createUploadPanel({
    storage: new RunStorage(),
    onStart: (picked, all) => {
      if (picked.length > 2) {
        openGroupScreen(root, picked);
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
