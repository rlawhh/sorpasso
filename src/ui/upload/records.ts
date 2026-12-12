import { GpxParseError, parseGpx, type GpxPoint } from '../../parse/gpx';

/** One run read from an uploaded file. A GPX file with several tracks gives several records. */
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

const FIT_MESSAGE =
  'FIT 파일은 아직 읽을 수 없어요. 지금은 GPX 파일을 올려 주세요.';
const ZIP_MESSAGE =
  'zip 파일은 풀어서 올려 주세요. Apple 건강은 apple_health_export/workout-routes 폴더 안의 GPX 파일이에요.';
const DUPLICATE_MESSAGE = '이미 올린 기록이에요.';
const UNREADABLE_MESSAGE = '파일을 읽지 못했어요.';

/**
 * Same start and end time, same number of points and same first and last spot = the same record uploaded again.
 * Two different runs that start at the same second still get different ids.
 */
function recordId(segments: GpxPoint[][]): string {
  const points = segments.flat();
  const first = points[0];
  const last = points[points.length - 1];
  return [
    first.timestampMs,
    last.timestampMs,
    points.length,
    first.lat,
    first.lng,
    last.lat,
    last.lng,
  ].join('|');
}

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
    if (lowerName.endsWith('.fit')) {
      problems.push({ fileName, message: FIT_MESSAGE });
      continue;
    }
    if (lowerName.endsWith('.zip')) {
      problems.push({ fileName, message: ZIP_MESSAGE });
      continue;
    }

    let tracks;
    try {
      tracks = parseGpx(await file.text()).tracks;
    } catch (error) {
      const message =
        error instanceof GpxParseError ? error.message : UNREADABLE_MESSAGE;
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

/** "12/06 (토)" in the browser's local time. */
export function formatDay(ms: number): string {
  const date = new Date(ms);
  return `${twoDigits(date.getMonth() + 1)}/${twoDigits(date.getDate())} (${WEEKDAYS[date.getDay()]})`;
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
