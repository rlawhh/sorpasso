import './theme.css';
import './style.css';
import { openBattleScreen } from './ui/battle/battleScreen';
import { createLineupPanel } from './ui/battle/lineupPanel';
import { createTwinPanel } from './ui/battle/twinExport';
import { openCourseScreen } from './ui/course/courseScreen';
import { createHomePage } from './ui/home/homePage';
import { RunStorage } from './store/runStorage';
import { createPassage } from './ui/passage';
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
    passage: createPassage(root),
    onCourse: (record, records) => {
      const course = openCourseScreen(root, record, {
        records,
        backTo: '홈',
        onCompare: ([one, other]) =>
          openPairScreen(course.element, [one, other], { backTo: '코스' }),
      });
    },
    battle: () =>
      createLineupPanel({
        storage: new RunStorage(),
        onStart: (entrants) => openBattleScreen(root, entrants),
      }),
    records: () =>
      createUploadPanel({
        storage: new RunStorage(),
        onStart: (picked, all) => {
          if (picked.length > 2) {
            openGroupScreen(root, picked, { backTo: '기록' });
          } else if (picked.length === 2) {
            openPairScreen(root, [picked[0], picked[1]], { backTo: '기록' });
          } else {
            const course = openCourseScreen(root, picked[0], {
              records: all,
              backTo: '기록',
              // On top of the course, so going back from the comparison leads there.
              onCompare: ([one, other]) =>
                openPairScreen(course.element, [one, other], {
                  backTo: '코스',
                }),
            });
          }
        },
      }),
    twin: (run) =>
      createTwinPanel(
        run,
        new Date(run.record.startMs).toISOString().slice(0, 10),
        run.record.id,
      ),
  });
  keepDropsOut(home);
  root.replaceChildren(home);
}

/** A file dropped beside a list would make the browser open it and lose what was uploaded. */
function keepDropsOut(screen: HTMLElement): void {
  screen.addEventListener('dragover', (event) => event.preventDefault());
  screen.addEventListener('drop', (event) => event.preventDefault());
}

showStartScreen();
