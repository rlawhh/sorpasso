import '../upload/upload.css';
import './lineup.css';
import {
  formatDay,
  formatDuration,
  readRecordFiles,
  type UploadedRecord,
  type UploadProblem,
} from '../upload/records';
import { formatKm, runTotals, type RunTotals } from '../upload/totals';
import {
  parseTwinFile,
  TwinFileError,
  type TwinFile,
} from '../../parse/twinFile';
import type { ReceivedTwin } from '../../store/runStorage';
import { trackRun } from '../course/run';
import { askTwice } from '../twice';
import {
  cleanName,
  defaultName,
  lookOf,
  MAX_ENTRANTS,
  type Entrant,
} from './battleScreen';
import { loadMini } from '../../twin/miniRunner';
import { createArena, nameHeads, type ArenaSpot } from './arena';
import {
  forgetBattle,
  onBattles,
  readBattles,
  timeText,
  wordsOf,
  type Battle,
} from './battleHistory';
import { openPodium } from './podiumScreen';
import { showCast } from './podiumStage';

/** What to do next, by how many stand at the start. */
const STANDING = [
  '두 명부터 네 명까지, 저마다 달린 기록으로 겨뤄요.',
  '한 명이 더 서면 시작할 수 있어요.',
  '맨 위가 나예요. 이름은 눌러서 바꿀 수 있어요.',
  '맨 위가 나예요. 이름은 눌러서 바꿀 수 있어요.',
  '네 명이 다 섰어요. 맨 위가 나예요.',
];
const FULL_MESSAGE = '네 명까지만 함께 달릴 수 있어요.';
const NOTHING_TO_RACE = '움직인 거리가 없는 기록은 겨룰 수 없어요. 빼 주세요.';
const ALREADY_IN = '이미 넣은 분신이에요.';
const NOT_KEPT =
  '저장하지 못했어요. 지금은 같이 달릴 수 있지만 다음에는 다시 올려야 해요.';
const NOT_RESTORED = '받아 둔 분신을 불러오지 못했어요.';
const NOT_FORGOTTEN = '지우지 못했어요. 아직 이 브라우저에 남아 있어요.';
const NOT_RENAMED =
  '이름을 저장하지 못했어요. 이번 대결에서만 이 이름으로 달려요.';

/** Where friends' twins are kept between visits: 김재환's RunStorage in the app, a plain list in tests. */
export interface TwinStore {
  listReceivedTwins(): Promise<ReceivedTwin[]>;
  saveReceivedTwin(json: string, displayName?: string): Promise<ReceivedTwin>;
  deleteReceivedTwin(id: string): Promise<unknown>;
  /** My own records, where the store keeps them too: offered in the line-up, so no file has to be found again. */
  listRuns?(): Promise<UploadedRecord[]>;
}

/** Two twins are the same one when everything in their files is. */
const sameTwin = (a: TwinFile, b: TwinFile) =>
  JSON.stringify(a) === JSON.stringify(b);

export interface LineupPanelOptions {
  /** Given, twins that come in are kept there with their names and offered again the next time. */
  storage?: TwinStore;
  /** The main button was pressed with two to four people entered. The names are as typed: empty where none was. */
  onStart?: (entrants: Entrant[]) => void;
}

/**
 * Who runs in a battle: one GPX or FIT file or one twin file a friend sent per person, in the order they were put
 * in, each with a name. A friend's twin stays in the browser's store, so it can be put in again without its file.
 * It is the first thing seen of the world the battle is in, so that world fills the screen and the list is written on
 * it; what is needed only now and then (putting people in, the battles before) opens over it.
 */
export function createLineupPanel({
  storage,
  onStart,
}: LineupPanelOptions = {}): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'lu-panel';
  panel.innerHTML = `
    <section class="lu-cover">
      <div class="lu-stage" aria-hidden="true"></div>
      <div class="lu-words">
        <h1>대결</h1>
        <p class="lu-standing" role="status"></p>
        <ul class="up-problems" aria-live="polite"></ul>
        <ol class="lu-list"></ol>
        <div class="lu-acts">
          <button type="button" class="lu-first btn-main">기록 파일 올리기</button>
          <button type="button" class="up-start btn-main" disabled>대결 시작</button>
          <button type="button" class="lu-more btn-line">사람 넣기</button>
          <button type="button" class="lu-older btn-plain" hidden>지난 대결</button>
        </div>
      </div>
    </section>
    <input type="file" multiple accept=".gpx,.fit,.zip,.json" hidden />
    <dialog class="lu-sheet lu-give" aria-label="사람 넣기">
      <h2>사람 넣기</h2>
      <button type="button" class="up-add btn-plain">기록 파일 올리기</button>
      <section class="lu-mine lu-shelf" hidden>
        <h3>내 기록에서 넣기</h3>
        <ul></ul>
      </section>
      <section class="lu-kept lu-shelf" hidden>
        <h3>받아 둔 분신</h3>
        <ul></ul>
      </section>
      <p class="lu-note">${
        storage
          ? '기록 파일은 이 브라우저 안에서만 읽어요. 친구에게 받은 분신 파일과 지난 대결의 결과는 이 브라우저에 저장해 둬요.'
          : '기록은 이 브라우저 안에서만 읽어요. 새로고침하면 사라지고, 지난 대결의 결과만 남아요.'
      }</p>
      <button type="button" class="lu-close btn-line">닫기</button>
    </dialog>
    <dialog class="lu-sheet lu-past" aria-label="지난 대결">
      <h2>지난 대결</h2>
      <ul></ul>
      <button type="button" class="lu-close btn-line">닫기</button>
    </dialog>
  `;
  const find = <T extends HTMLElement>(selector: string) =>
    panel.querySelector<T>(selector)!;
  const input = find<HTMLInputElement>('input[type="file"]');
  const list = find('.lu-list');
  const [give, past] = ['.lu-give', '.lu-past'].map((selector) =>
    find<HTMLDialogElement>(selector),
  );
  const troubles = find('.up-problems');
  for (const sheet of [give, past]) {
    sheet.querySelector('.lu-close')!.addEventListener('click', () => {
      sheet.close();
    });
    // Pressed beside it.
    sheet.addEventListener('click', (event) => {
      if (event.target === sheet) sheet.close();
    });
  }
  /** What goes wrong is said where the person is looking: in the sheet while it is open. */
  const openGive = (): void => {
    showProblems([]);
    give.querySelector('h2')!.after(troubles);
    give.showModal();
  };
  give.addEventListener('close', () => find('.lu-standing').after(troubles));

  let entrants: Entrant[] = [];
  // The world of the battle, and everyone entered on its start line, under their name. The race opens on this very
  // picture.
  const room = find('.lu-stage');
  let tags: HTMLElement[] = [];
  let name: (spots: readonly ArenaSpot[]) => void = () => {};
  const waiting = showCast(
    room,
    async (canvas) => {
      const looks = entrants.map((entrant, lane) => lookOf(entrant, lane));
      let spots: ArenaSpot[] = [];
      const arena = await createArena(canvas, {
        count: looks.length,
        widest: 1,
        // So far off that no finish is in sight.
        total: 1e6,
        cast: (lane) => loadMini(looks[lane]),
        onDraw: (now) => (spots = now),
        fromFront: true,
      });
      return {
        draw(seconds: number) {
          arena.stand(seconds);
          return spots;
        },
        resize: arena.resize,
        close: arena.close,
      };
    },
    (spots) => {
      // Someone has just come or gone: the names wait for the picture with them in it.
      if (spots.length === tags.length) name(spots);
    },
  );
  function fillRoom(): void {
    for (const tag of tags) tag.remove();
    tags = entrants.map(({ name }, lane) => {
      const tag = document.createElement('span');
      tag.className = lane ? 'bt-tag' : 'bt-tag bt-mine';
      tag.textContent = cleanName(name, lane);
      return tag;
    });
    room.append(...tags);
    name = nameHeads(tags);
    waiting.refresh();
  }
  /** Friends' twins in the browser's store. */
  let kept: ReceivedTwin[] = [];
  /** My own records in the browser's store, newest first. */
  let mine: UploadedRecord[] = [];
  const inLineupRecord = ({ id }: UploadedRecord) =>
    entrants.some((entrant) => 'record' in entrant && entrant.record.id === id);
  const inLineup = (twin: TwinFile) =>
    entrants.some(
      (entrant) => 'twin' in entrant && sameTwin(entrant.twin, twin),
    );
  const showProblems = (problems: UploadProblem[]) =>
    troubles.replaceChildren(
      ...problems.map(({ fileName, message }) => {
        const item = document.createElement('li');
        item.textContent = `${fileName}: ${message}`;
        return item;
      }),
    );

  async function add(files: File[]): Promise<void> {
    const problems: UploadProblem[] = [];
    // One file at a time, so people stand in the order their files were picked.
    for (const file of files) {
      const joining: Entrant[] = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        // A twin file a friend sent. Its parser says what is wrong in words meant for the screen.
        try {
          const twin = parseTwinFile(await file.text());
          if (inLineup(twin)) {
            problems.push({ fileName: file.name, message: ALREADY_IN });
            continue;
          }
          const saved = await keep(twin, undefined, file.name, problems);
          joining.push({
            name: saved?.displayName ?? '',
            twin,
            fileName: file.name,
            keptId: saved?.id,
          });
        } catch (error) {
          problems.push({
            fileName: file.name,
            message:
              error instanceof TwinFileError
                ? error.message
                : '파일을 읽지 못했어요.',
          });
        }
      } else {
        const read = await readRecordFiles(
          [file],
          new Set(
            entrants.flatMap((entrant) =>
              'record' in entrant ? [entrant.record.id] : [],
            ),
          ),
        );
        problems.push(...read.problems);
        joining.push(...read.added.map((record) => ({ name: '', record })));
      }
      for (const entrant of joining) {
        // Saving took a while: the same twin may have been put in meanwhile.
        if ('twin' in entrant && inLineup(entrant.twin))
          problems.push({ fileName: file.name, message: ALREADY_IN });
        else if (entrants.length < MAX_ENTRANTS) entrants.push(entrant);
        else problems.push({ fileName: file.name, message: FULL_MESSAGE });
      }
    }
    showProblems(problems);
    show();
  }

  /** Puts a twin (or its new name) into the store; null without a store or when that fails. */
  async function keep(
    twin: TwinFile,
    name: string | undefined,
    fileName: string,
    problems: UploadProblem[],
    message = NOT_KEPT,
  ): Promise<ReceivedTwin | null> {
    if (!storage) return null;
    try {
      const saved = await storage.saveReceivedTwin(JSON.stringify(twin), name);
      kept = [saved, ...kept.filter(({ id }) => id !== saved.id)];
      return saved;
    } catch (error) {
      console.error(error);
      problems.push({ fileName, message });
      return null;
    }
  }

  /** The twins kept from earlier visits. */
  async function restore(store: TwinStore): Promise<void> {
    try {
      kept = await store.listReceivedTwins();
      mine = [...((await store.listRuns?.()) ?? [])].sort(
        (a, b) => b.startMs - a.startMs,
      );
    } catch (error) {
      console.error(error);
      showProblems([{ fileName: '저장소', message: NOT_RESTORED }]);
    }
    show();
  }

  /** One of my own records that is not in the line-up yet. */
  function mineLine(record: UploadedRecord): HTMLElement {
    const { metres, seconds } = runTotals(record);
    const line = document.createElement('li');
    const day = document.createElement('b');
    day.textContent = formatDay(record.startMs);
    const facts = document.createElement('span');
    facts.textContent = `${formatKm(metres)}, ${formatDuration(seconds * 1000)}`;
    const join = document.createElement('button');
    join.type = 'button';
    join.className = 'lu-join btn-plain';
    join.textContent = '넣기';
    join.setAttribute('aria-label', `${day.textContent} 기록 넣기`);
    join.addEventListener('click', () =>
      // In turn with the uploads, as the kept twins are.
      run(async () => {
        if (entrants.length >= MAX_ENTRANTS) {
          showProblems([{ fileName: day.textContent!, message: FULL_MESSAGE }]);
          return;
        }
        if (!inLineupRecord(record)) entrants.push({ name: '', record });
        show();
      }),
    );
    line.append(day, facts, join);
    return line;
  }

  /** One kept twin that is not in the line-up: put it in, or throw it away. */
  function keptLine({ id, file, displayName }: ReceivedTwin): HTMLElement {
    const { metres, seconds } = trackRun(file.record);
    const line = document.createElement('li');
    const name = document.createElement('b');
    name.textContent = displayName ?? '이름 없는 분신';
    // The row has little room: a name cut short can still be read in full.
    name.title = name.textContent;
    const facts = document.createElement('span');
    facts.textContent = `${formatKm(metres)}, ${formatDuration(seconds * 1000)}`;
    const button = (
      className: string,
      label: string,
      act: () => void,
      /** Throws something away, so it asks once more first. */
      twice = false,
    ) => {
      const made = document.createElement('button');
      made.type = 'button';
      made.className = `${className} btn-plain`;
      made.textContent = label;
      made.setAttribute('aria-label', `${name.textContent} ${label}`);
      if (twice) askTwice(made, act);
      else made.addEventListener('click', act);
      return made;
    };
    line.append(
      name,
      facts,
      button('lu-join', '넣기', () =>
        // In turn with the uploads: one that is still saving this very twin puts it in first.
        run(async () => {
          if (inLineup(file)) return show();
          if (entrants.length >= MAX_ENTRANTS) {
            showProblems([
              { fileName: name.textContent!, message: FULL_MESSAGE },
            ]);
            return;
          }
          entrants.push({
            name: displayName ?? '',
            twin: file,
            fileName: '',
            keptId: id,
          });
          show();
        }),
      ),
      button(
        'lu-forget',
        '지우기',
        () =>
          run(async () => {
            try {
              await storage?.deleteReceivedTwin(id);
            } catch (error) {
              // It is still in the store, so it stays offered: the list never says less than the store holds.
              console.error(error);
              showProblems([
                { fileName: name.textContent!, message: NOT_FORGOTTEN },
              ]);
              return;
            }
            kept = kept.filter((other) => other.id !== id);
            show();
          }),
        true,
      ),
    );
    return line;
  }

  /** One battle that is over: when, who won, everyone's time, how far. It opens its ceremony. */
  function pastLine(battle: Battle): HTMLElement {
    const line = document.createElement('li');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'lu-result lu-open';
    const winners = battle.runners.filter(({ place }) => place === 1);
    const cells = [
      formatDay(battle.at),
      // The same headline as on its ceremony, only that here it has to say who.
      winners.length === 1 ? `${winners[0].name} 우승` : wordsOf(battle).title,
      battle.runners
        .map((runner) => `${runner.name} ${timeText(runner)}`)
        .join(', '),
      formatKm(battle.metres),
    ];
    open.append(
      ...cells.map((words, k) => {
        const cell = document.createElement(k === 1 ? 'b' : 'span');
        cell.textContent = words;
        return cell;
      }),
    );
    open.addEventListener('click', () => {
      past.close();
      openPodium(panel.closest<HTMLElement>('#app') ?? document.body, battle);
    });
    const forget = document.createElement('button');
    forget.type = 'button';
    forget.className = 'lu-forget btn-plain';
    forget.textContent = '지우기';
    forget.setAttribute('aria-label', `${cells[0]} 대결 지우기`);
    askTwice(forget, () => forgetBattle(battle.id));
    line.append(open, forget);
    return line;
  }
  function showPast(): void {
    const battles = readBattles();
    find('.lu-older').hidden = battles.length === 0;
    if (battles.length === 0) past.close();
    past.querySelector('ul')!.replaceChildren(...battles.map(pastLine));
  }
  onBattles(showPast);
  showPast();

  function show(): void {
    list.hidden = entrants.length === 0;
    list.replaceChildren(
      ...entrants.map((entrant, lane) =>
        row(
          entrant,
          lane,
          () => {
            entrants = entrants.filter((other) => other !== entrant);
            show();
          },
          // A kept twin is found again by the name it was given here.
          () => {
            if ('twin' in entrant && entrant.keptId) {
              // In turn with uploads and deletions, and a name that could not be saved is said out loud.
              run(async () => {
                const problems: UploadProblem[] = [];
                await keep(
                  entrant.twin,
                  entrant.name,
                  entrant.name || '이름 없는 분신',
                  problems,
                  NOT_RENAMED,
                );
                if (problems.length > 0) showProblems(problems);
              });
            }
          },
          // The name over the head follows the typing.
          () => {
            if (tags[lane])
              tags[lane].textContent = cleanName(entrant.name, lane);
            name = nameHeads(tags);
          },
        ),
      ),
    );
    fillRoom();
    const offered = kept.filter(({ file }) => !inLineup(file));
    const own = mine.filter((record) => !inLineupRecord(record));
    find('.lu-mine').hidden = own.length === 0;
    find('.lu-mine ul').replaceChildren(...own.map(mineLine));
    find('.lu-kept').hidden = offered.length === 0;
    find('.lu-kept ul').replaceChildren(...offered.map(keptLine));
    // A battle goes over the distance everyone has; with someone who never moved there is none.
    const still = entrants.some((entrant) => totalsOf(entrant).metres <= 0);
    find('.lu-standing').textContent = still
      ? NOTHING_TO_RACE
      : STANDING[entrants.length];
    const start = find<HTMLButtonElement>('.up-start');
    start.disabled = entrants.length < 2 || still;
    // With nobody there the two ways to put somebody in stand in its place.
    const nobody = entrants.length === 0;
    const full = entrants.length >= MAX_ENTRANTS;
    find('.lu-first').hidden = !nobody;
    start.hidden = nobody;
    const more = find<HTMLButtonElement>('.lu-more');
    more.hidden = nobody && !own.length && !offered.length;
    more.textContent = !nobody
      ? '사람 넣기'
      : own.length
        ? '내 기록에서 넣기'
        : '받아 둔 분신 넣기';
    more.disabled = full;
    if (full) give.close();
  }

  // Uploads run one after another: a second pick while the first is still reading must see its records.
  let queue = Promise.resolve();
  let pending = 0;
  function enqueue(files: File[]): void {
    if (files.length > 0) run(() => add(files));
  }
  function run(job: () => Promise<void>): void {
    pending++;
    list.setAttribute('aria-busy', 'true');
    queue = queue
      .then(job)
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        pending--;
        if (pending === 0) list.setAttribute('aria-busy', 'false');
      });
  }

  for (const way of ['.up-add', '.lu-first'])
    find(way).addEventListener('click', () => input.click());
  find('.lu-more').addEventListener('click', openGive);
  find('.lu-older').addEventListener('click', () => past.showModal());
  input.addEventListener('change', () => {
    // Who came in, and what did not, is read on the screen itself.
    give.close();
    enqueue(Array.from(input.files ?? []));
    input.value = ''; // so picking the same file again still fires 'change'
  });
  panel.addEventListener('dragover', (event) => {
    event.preventDefault();
    panel.classList.add('up-dragging');
  });
  panel.addEventListener('dragleave', () =>
    panel.classList.remove('up-dragging'),
  );
  panel.addEventListener('drop', (event) => {
    event.preventDefault();
    panel.classList.remove('up-dragging');
    enqueue(Array.from(event.dataTransfer?.files ?? []));
  });
  find('.up-start').addEventListener('click', () => onStart?.([...entrants]));

  show();
  if (storage) run(() => restore(storage));
  return panel;
}

/** Distance, time and pace of what an entrant brought. */
const totalsOf = (entrant: Entrant): RunTotals =>
  'twin' in entrant ? trackRun(entrant.twin.record) : runTotals(entrant.record);

/** One person: the colour they run in, a name to type, what they ran, and a way out. */
function row(
  entrant: Entrant,
  lane: number,
  leave: () => void,
  named: () => void,
  renamed: () => void,
): HTMLElement {
  const { metres, seconds } = totalsOf(entrant);
  const line = document.createElement('li');
  line.className = 'lu-row';

  const dot = document.createElement('i');
  dot.style.background = lookOf(entrant, lane).shirt;

  const name = document.createElement('input');
  name.className = 'lu-name';
  name.maxLength = 10;
  name.value = entrant.name;
  name.placeholder = defaultName(lane);
  name.autocomplete = 'off';
  name.setAttribute('aria-label', `${lane + 1}번 레인 이름, 10자까지`);
  name.addEventListener('input', () => {
    entrant.name = name.value;
    renamed();
  });
  name.addEventListener('change', named);
  // Which file it is tells who it is, until the name is typed.
  const file = document.createElement('small');
  file.textContent = `${formatKm(metres)}, ${
    'twin' in entrant
      ? entrant.fileName
        ? `${entrant.fileName}, 분신 파일`
        : '받아 둔 분신 파일'
      : entrant.record.fileName
  }`;
  file.title = file.textContent;
  const time = document.createElement('span');
  time.textContent = formatDuration(seconds * 1000);
  const out = document.createElement('button');
  out.type = 'button';
  out.className = 'lu-leave btn-plain';
  out.textContent = '빼기';
  out.setAttribute('aria-label', `${lane + 1}번 레인 빼기`);
  out.addEventListener('click', leave);

  line.append(dot, name, file, time, out);
  return line;
}
