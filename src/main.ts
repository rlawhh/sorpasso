import './theme.css';
import './style.css';
import { openBattleScreen } from './ui/battle/battleScreen';
import { createLineupPanel } from './ui/battle/lineupPanel';
import { openTwinExport } from './ui/battle/twinExport';
import { openCourseScreen } from './ui/course/courseScreen';
import { createHomePage } from './ui/home/homePage';
import { RunStorage } from './store/runStorage';
import { createUploadPanel } from './ui/upload/uploadPanel';
import { openGroupScreen } from './ui/versus/groupScreen';
import { openPairScreen } from './ui/versus/pairScreen';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('앱을 표시할 요소를 찾을 수 없습니다.');
}

const root = app;

/** The page everything starts from; the deeper screens open on top of it and lead back here. */
function showStartScreen(): void {
  const home = createHomePage({
    storage: new RunStorage(),
    onReplay: (pair) => openPairScreen(root, pair, { backTo: '처음으로' }),
    onCourse: (record, records) => {
      const course = openCourseScreen(root, record, {
        records,
        backTo: '처음으로',
        onCompare: ([one, other]) =>
          openPairScreen(course.element, [one, other], { backTo: '코스' }),
      });
    },
    onBattle: () => showLineupScreen(root),
    onPick: () => showUploadScreen(root),
    onTwin: (run) =>
      openTwinExport(
        root,
        run,
        new Date(run.record.startMs).toISOString().slice(0, 10),
      ),
  });
  root.replaceChildren(home);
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
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'btn-plain btn-back home-back';
  back.textContent = '처음으로';
  back.addEventListener('click', showStartScreen);
  screen.append(back, panel);
  root.replaceChildren(screen);
}
