import {
  GpxParseError,
  parseGpx,
  type GpxPoint,
  type GpxTrack,
} from '../../parse/gpx';

/** One run read from an uploaded GPX or FIT file. A GPX file with several tracks gives several records. */
export interface UploadedRecord {
  /** Made from the record's times and spots (see recordId): the same record uploaded twice gets the same id. */
  id: string;
  fileName: string;
  /** Time of the first point, UTC milliseconds. */
  startMs: number;
  /** Time of the last point, UTC milliseconds. */
  endMs: number;
  /** The track's parts as parsed, split where GPS was lost. */
  segments: GpxPoint[][];
}

/** A file that gave no record, with the reason to show. */
export interface UploadProblem {
  fileName: string;
  message: string;
}

export interface ReadResult {
  /** Newest first. */
  added: UploadedRecord[];
  problems: UploadProblem[];
}

const ZIP_MESSAGE =
  'zip 파일은 풀어서 올려 주세요. Apple 건강은 apple_health_export/workout-routes 폴더 안의 GPX 파일이에요.';
const DUPLICATE_MESSAGE = '이미 올린 기록이에요.';
const UNREADABLE_MESSAGE = '파일을 읽지 못했어요.';

/**
 * Every point's time and spot, boiled down to a short text: the same record uploaded twice gets the same id,
 * and two runs that differ anywhere (even one middle point) get different ids.
 */
function recordId(segments: GpxPoint[][]): string {
  const points = segments.flat();
  const text = points
    .map((point) => `${point.timestampMs},${point.lat},${point.lng}`)
    .join(';');
  return `${points[0].timestampMs}-${points.length}-${hash53(text)}`;
}

/** cyrb53: a small, fast 53-bit string hash (public domain). Not for security, only to tell records apart. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The FIT reader brings a library along, so it is only fetched once somebody picks a FIT file. */
async function readFit(file: File): Promise<GpxTrack[]> {
  const { parseFit } = await import('../../parse/fit');
  return (await parseFit(await file.arrayBuffer())).tracks;
}

/** A FitParseError, told by its name: the class itself is not loaded until a FIT file is read. */
const isFitError = (error: unknown): error is Error =>
  error instanceof Error && error.name === 'FitParseError';

/**
 * Reads uploaded files into records. Bad files don't stop the good ones: each gets a problem line.
 * A record whose id is already known (or appeared earlier in this batch) is skipped.
 */
export async function readRecordFiles(
  files: readonly File[],
  knownIds: ReadonlySet<string>,
): Promise<ReadResult> {
  const seen = new Set(knownIds);
  const added: UploadedRecord[] = [];
  const problems: UploadProblem[] = [];

  for (const file of files) {
    const fileName = file.name;
    const lowerName = fileName.toLowerCase();
    if (lowerName.endsWith('.zip')) {
      problems.push({ fileName, message: ZIP_MESSAGE });
      continue;
    }

    let tracks;
    try {
      tracks = lowerName.endsWith('.fit')
        ? await readFit(file)
        : parseGpx(await file.text()).tracks;
    } catch (error) {
      // Both parsers say what is wrong in words meant for the screen.
      const message =
        error instanceof GpxParseError || isFitError(error)
          ? error.message
          : UNREADABLE_MESSAGE;
      problems.push({ fileName, message });
      continue;
    }

    // parseGpx drops empty parts and rejects tracks with no points, so every part has a first and last point.
    for (const { segments } of tracks) {
      const lastPart = segments[segments.length - 1];
      const startMs = segments[0][0].timestampMs;
      const endMs = lastPart[lastPart.length - 1].timestampMs;
      const id = recordId(segments);
      if (seen.has(id)) {
        problems.push({ fileName, message: DUPLICATE_MESSAGE });
        continue;
      }
      seen.add(id);
      added.push({ id, fileName, startMs, endMs, segments });
    }
  }

  added.sort((a, b) => b.startMs - a.startMs);
  return { added, problems };
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const twoDigits = (value: number): string => String(value).padStart(2, '0');

/** "2026년" in the browser's local time: for the list of all records, where one day can come up in several years. */
export const formatYear = (ms: number): string =>
  `${new Date(ms).getFullYear()}년`;

/** "12월 6일" in the browser's local time. */
export function formatDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

/** "12월 6일 일요일" in the browser's local time. */
export function formatLongDay(ms: number): string {
  return `${formatDay(ms)} ${WEEKDAYS[new Date(ms).getDay()]}요일`;
}

/** "오전 7:12", "오후 12:05" in the browser's local time. */
export function formatClock(ms: number): string {
  const date = new Date(ms);
  const hours = date.getHours();
  const half = hours < 12 ? '오전' : '오후';
  return `${half} ${hours % 12 || 12}:${twoDigits(date.getMinutes())}`;
}

/** "25:41", or "1:02:05" from one hour. Parts of a second are dropped. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = twoDigits(totalSeconds % 60);
  return hours > 0
    ? `${hours}:${twoDigits(minutes)}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** Longer than this between two points = GPS was lost. Same as MAX_INTERVAL_MS in the playback converter (#19). */
const GPS_GAP_MS = 10_000;

/** The track's parts, also cut inside a part where GPS was lost, so the map draws no line across a gap. */
export function splitAtGaps(segments: GpxPoint[][]): GpxPoint[][] {
  return segments.flatMap((segment) => {
    const parts = [[segment[0]]];
    for (let i = 1; i < segment.length; i++) {
      if (segment[i].timestampMs - segment[i - 1].timestampMs > GPS_GAP_MS) {
        parts.push([]);
      }
      parts[parts.length - 1].push(segment[i]);
    }
    return parts;
  });
}
