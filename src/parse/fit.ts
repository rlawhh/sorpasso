import FitParser from 'fit-file-parser';
import type { GpxPoint, ParsedGpx } from './gpx';

export type FitErrorCode =
  | 'EMPTY_INPUT'
  | 'INVALID_FIT'
  | 'UNSUPPORTED_ACTIVITY'
  | 'NO_GPS_POINTS'
  | 'INVALID_COORDINATE'
  | 'INVALID_TIME'
  | 'NON_INCREASING_TIME'
  | 'INVALID_ELEVATION';

export class FitParseError extends Error {
  constructor(
    readonly code: FitErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'FitParseError';
  }
}

/** Decode a single FIT activity into the same timestamped tracks used by GPX. */
export async function parseFit(buffer: ArrayBuffer): Promise<ParsedGpx> {
  if (!buffer.byteLength) {
    throw new FitParseError('EMPTY_INPUT', 'FIT 파일이 비어 있습니다.');
  }

  let activity;
  try {
    const parser = new FitParser({
      force: false,
      strict: true,
      lengthUnit: 'm',
    });
    activity = await parser.parseAsync(buffer);
  } catch {
    throw new FitParseError(
      'INVALID_FIT',
      'FIT 파일이 손상되었거나 올바른 형식이 아닙니다.',
    );
  }

  if (
    activity.file_ids?.some(
      ({ type }) => type !== undefined && type !== 'activity',
    ) ||
    (activity.sessions?.length ?? 0) > 1
  ) {
    throw new FitParseError(
      'UNSUPPORTED_ACTIVITY',
      '한 개의 GPS 활동 기록이 들어 있는 FIT 파일을 올려 주세요.',
    );
  }

  const segments: GpxPoint[][] = [];
  let segment: GpxPoint[] = [];
  let previousTimestamp: number | undefined;

  for (const record of activity.records ?? []) {
    // The library converts FIT semicircles to degrees and altitude to metres.
    const lat = record.position_lat;
    const lng = record.position_long;
    if (lat === undefined || lng === undefined) {
      if (segment.length) segments.push(segment);
      segment = [];
      continue;
    }
    if (
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng >= 180
    ) {
      throw new FitParseError(
        'INVALID_COORDINATE',
        'FIT 기록의 위도 또는 경도가 올바르지 않습니다.',
      );
    }

    const timestampMs = record.timestamp?.getTime();
    if (timestampMs === undefined || !Number.isFinite(timestampMs)) {
      throw new FitParseError(
        'INVALID_TIME',
        '위치가 있는 FIT 지점에 유효한 시각이 필요합니다.',
      );
    }
    if (
      previousTimestamp !== undefined &&
      (timestampMs < previousTimestamp ||
        (timestampMs === previousTimestamp && !segment.length))
    ) {
      throw new FitParseError(
        'NON_INCREASING_TIME',
        'FIT 기록의 시각이 역행하거나 GPS 구간 경계에서 중복됩니다.',
      );
    }

    const elevationMeters = record.enhanced_altitude ?? record.altitude ?? null;
    if (elevationMeters !== null && !Number.isFinite(elevationMeters)) {
      throw new FitParseError(
        'INVALID_ELEVATION',
        'FIT 기록의 고도가 올바르지 않습니다.',
      );
    }
    if (timestampMs === previousTimestamp) continue;
    segment.push({ lat, lng, timestampMs, elevationMeters });
    previousTimestamp = timestampMs;
  }
  if (segment.length) segments.push(segment);
  if (!segments.length) {
    throw new FitParseError(
      'NO_GPS_POINTS',
      'FIT 파일에 GPS 위치가 포함된 기록 지점이 없습니다.',
    );
  }

  return { tracks: [{ name: null, segments }] };
}
