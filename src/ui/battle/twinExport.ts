import {
  KENNEY_CHARACTERS,
  type KenneyCharacter,
} from '../../outfit/kenneyOutfit';
import { serializeTwinFile, TwinFileError } from '../../parse/twinFile';
import { MINI_BOTTOM, MINI_SHOES } from '../../twin/miniRunner';
import type { Run } from '../course/run';
import { SHIRTS } from '../versus/stage';
import './twinExport.css';

/** What I choose for my twin: who it is and what it wears. Colours are "#rrggbb". */
export interface TwinLook {
  character: KenneyCharacter;
  shirt: string;
  /** Left out, the trousers and shoes everybody wears. */
  bottom?: string;
  shoes?: string;
}

/**
 * My run as the twin file a friend can load: the run second by second, the character and its clothes. No name, no
 * file name and no date go in; the places the run went through do.
 */
export function twinFileOf(
  run: Run,
  { character, shirt, bottom = MINI_BOTTOM, shoes = MINI_SHOES }: TwinLook,
): string {
  return serializeTwinFile({
    record: run.track,
    characterId: character,
    outfit: { top: shirt, bottom, shoes },
  });
}

/** "여자 A" … "남자 G", in the order of the character files. */
const characterName = (character: KenneyCharacter) =>
  `${character.startsWith('female') ? '여자' : '남자'} ${character.slice(-1).toUpperCase()}`;

/**
 * Asks who my twin is and what it wears, then hands the file to the browser to save. `day` goes into the file's
 * name only ("2026-12-13"), so I can tell my files apart.
 */
export function openTwinExport(host: HTMLElement, run: Run, day: string): void {
  // ponytail: no picture of the character yet, only its name. A small preview comes with the dressing-up screen.
  const random =
    KENNEY_CHARACTERS[Math.floor(Math.random() * KENNEY_CHARACTERS.length)];
  const dialog = document.createElement('dialog');
  dialog.className = 'twin-export';
  dialog.innerHTML = `
    <form method="dialog">
      <h2>분신 파일 만들기</h2>
      <p>이 기록을 친구에게 보낼 파일로 만들어요. 친구는 "친구와 대결하기"에서 이 파일을 올리면 돼요.</p>
      <label>캐릭터
        <select name="character">${KENNEY_CHARACTERS.map(
          (character) =>
            `<option value="${character}"${character === random ? ' selected' : ''}>${characterName(character)}</option>`,
        ).join('')}</select>
      </label>
      <label>셔츠 색 <input type="color" name="shirt" value="${SHIRTS[0]}" /></label>
      <label>바지 색 <input type="color" name="bottom" value="${MINI_BOTTOM}" /></label>
      <label>신발 색 <input type="color" name="shoes" value="${MINI_SHOES}" /></label>
      <p class="twin-warning">파일에는 달린 길의 위치가 그대로 들어가요. 집 앞에서 출발했다면 받는 사람이 그곳을 알 수 있어요. 이름과 날짜는 들어가지 않아요.</p>
      <div class="twin-actions">
        <button type="submit" value="cancel" class="btn-plain">취소</button>
        <button type="submit" value="save" class="btn-main">파일 받기</button>
      </div>
    </form>
  `;
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'save') {
      const form = new FormData(dialog.querySelector('form')!);
      let json: string;
      try {
        json = twinFileOf(run, {
          character: form.get('character') as KenneyCharacter,
          shirt: String(form.get('shirt')),
          bottom: String(form.get('bottom')),
          shoes: String(form.get('shoes')),
        });
      } catch (error) {
        // 김재환's writer refuses a run it would not read back (a GPS jump, for one) and says why.
        console.error(error);
        dialog.remove();
        alert(
          error instanceof TwinFileError
            ? `분신 파일을 만들지 못했어요. ${error.message}`
            : '분신 파일을 만들지 못했어요.',
        );
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(
        new Blob([json], { type: 'application/json' }),
      );
      link.download = `sorpasso-twin-${day}.json`;
      link.click();
      URL.revokeObjectURL(link.href);
    }
    dialog.remove();
  });
  host.append(dialog);
  dialog.showModal();
}
