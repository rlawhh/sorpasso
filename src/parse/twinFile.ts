import {
  KENNEY_ACCESSORIES,
  KENNEY_CHARACTERS,
  type KenneyAccessory,
  type KenneyCharacter,
  type Outfit,
} from '../outfit/kenneyOutfit';
import type { RunPoint } from '../types';

// A generous limit for one playback interval, including a fractional final slot.
// GPS can record movement between sampled seconds even when the slot is a gap.
const MAX_DISTANCE_INCREMENT_METERS = 100;

export interface TwinFile {
  version: 1;
  record: { durationSeconds: number; samples: RunPoint[] };
  characterId: KenneyCharacter;
  outfit: Outfit;
  accessory?: KenneyAccessory;
  startMs?: number;
}

export class TwinFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TwinFileError';
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isMember<T extends string>(
  values: readonly T[],
  value: unknown,
): value is T {
  return typeof value === 'string' && values.some((entry) => entry === value);
}

function isColour(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function readSample(value: unknown): RunPoint {
  if (!object(value))
    throw new TwinFileError('기록 지점의 형식이 올바르지 않습니다.');
  const { lng, lat, speed, distance, elevation, gap, breakBefore } = value;
  if (
    !finite(lng) ||
    lng < -180 ||
    lng >= 180 ||
    !finite(lat) ||
    lat < -90 ||
    lat > 90 ||
    !finite(speed) ||
    speed < 0 ||
    !finite(distance) ||
    distance < 0 ||
    (elevation !== null && !finite(elevation)) ||
    (gap !== undefined && gap !== true) ||
    (breakBefore !== undefined && breakBefore !== true) ||
    (gap === true &&
      (speed !== 0 || elevation !== null || breakBefore === true))
  ) {
    throw new TwinFileError(
      '기록 지점의 좌표·속도·거리·고도 또는 연결 정보가 올바르지 않습니다.',
    );
  }
  return {
    lng,
    lat,
    speed,
    distance,
    elevation,
    ...(gap === true ? { gap: true } : {}),
    ...(breakBefore === true ? { breakBefore: true } : {}),
  };
}

function readRecord(value: unknown): TwinFile['record'] {
  if (!object(value)) throw new TwinFileError('러닝 기록이 없습니다.');
  const { durationSeconds, samples } = value;
  if (
    !finite(durationSeconds) ||
    durationSeconds < 0 ||
    !Array.isArray(samples) ||
    samples.length !== Math.ceil(durationSeconds) + 1
  ) {
    throw new TwinFileError(
      '기록 시간과 1초 재생 데이터의 길이가 맞지 않습니다.',
    );
  }
  const points = Array.from(samples, readSample);
  const first = points[0];
  if (
    first.distance !== 0 ||
    first.gap ||
    first.breakBefore ||
    points.at(-1)?.gap
  ) {
    throw new TwinFileError('기록의 출발점 또는 도착점이 올바르지 않습니다.');
  }
  for (let i = 1; i < points.length; i++) {
    const distanceIncrease = points[i].distance - points[i - 1].distance;
    if (distanceIncrease < 0) {
      throw new TwinFileError(
        '누적 거리가 감소하는 기록은 불러올 수 없습니다.',
      );
    }
    if (distanceIncrease > MAX_DISTANCE_INCREMENT_METERS) {
      throw new TwinFileError(
        '1초 재생 구간의 누적 거리가 100m를 초과하여 증가한 기록은 사용할 수 없습니다.',
      );
    }
  }
  return { durationSeconds, samples: points };
}

function validate(value: unknown): TwinFile {
  if (!object(value) || value.version !== 1) {
    throw new TwinFileError('지원하지 않는 분신 파일 버전입니다.');
  }
  const { record, characterId, outfit, accessory, startMs } = value;
  if (!isMember(KENNEY_CHARACTERS, characterId)) {
    throw new TwinFileError('지원하지 않는 캐릭터입니다.');
  }
  if (
    !object(outfit) ||
    !isColour(outfit.top) ||
    !isColour(outfit.bottom) ||
    !isColour(outfit.shoes)
  ) {
    throw new TwinFileError('옷 색은 #RRGGBB 형식이어야 합니다.');
  }
  if (accessory !== undefined && !isMember(KENNEY_ACCESSORIES, accessory)) {
    throw new TwinFileError('지원하지 않는 액세서리입니다.');
  }
  if (
    startMs !== undefined &&
    (!finite(startMs) ||
      !Number.isInteger(startMs) ||
      Math.abs(startMs) > 8.64e15)
  ) {
    throw new TwinFileError('기록 시작 시각이 올바르지 않습니다.');
  }
  return {
    version: 1,
    record: readRecord(record),
    characterId,
    outfit: { top: outfit.top, bottom: outfit.bottom, shoes: outfit.shoes },
    ...(accessory !== undefined ? { accessory } : {}),
    ...(startMs !== undefined ? { startMs } : {}),
  };
}

/** Reads an untrusted JSON string, preserving the normalized timeline and its gaps. */
export function parseTwinFile(json: string): TwinFile {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new TwinFileError('분신 JSON 파일의 형식이 올바르지 않습니다.');
  }
  return validate(value);
}

/** Validates before exporting. GPS coordinates are included; share only with consent. */
export function serializeTwinFile(file: Omit<TwinFile, 'version'>): string {
  return JSON.stringify(validate({ ...file, version: 1 }));
}
