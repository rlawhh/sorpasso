/** GPX 입력 전용 타입. 지도·분신 공통 계약은 팀 합의 후 별도로 정한다. */
export interface GpxPoint {
  lat: number;
  lng: number;
  timestampMs: number;
  elevationMeters: number | null;
}

export interface GpxTrack {
  name: string | null;
  segments: GpxPoint[][];
}

export interface ParsedGpx {
  tracks: GpxTrack[];
}

export type GpxErrorCode =
  | 'EMPTY_INPUT'
  | 'INVALID_XML'
  | 'UNSUPPORTED_GPX'
  | 'UNSUPPORTED_DTD'
  | 'NO_TRACK_POINTS'
  | 'INVALID_STRUCTURE'
  | 'MISSING_COORDINATE'
  | 'INVALID_COORDINATE'
  | 'MISSING_TIME'
  | 'INVALID_TIME'
  | 'NON_INCREASING_TIME'
  | 'INVALID_ELEVATION';

export class GpxParseError extends Error {
  readonly code: GpxErrorCode;

  constructor(code: GpxErrorCode, message: string) {
    super(message);
    this.name = 'GpxParseError';
    this.code = code;
  }
}

const GPX_NAMESPACES = new Set([
  '',
  'http://www.topografix.com/GPX/1/0',
  'http://www.topografix.com/GPX/1/1',
]);
const DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/;

function children(parent: Element, name: string): Element[] {
  return Array.from(parent.children).filter(
    (child) =>
      child.localName === name && child.namespaceURI === parent.namespaceURI,
  );
}

function optionalText(parent: Element, name: string): string | null {
  const elements = children(parent, name);
  if (elements.length > 1) {
    throw new GpxParseError(
      'INVALID_STRUCTURE',
      `하나의 요소에 ${name} 값이 여러 개 있습니다.`,
    );
  }
  if (!elements.length) return null;
  if (elements[0].children.length) {
    throw new GpxParseError(
      'INVALID_STRUCTURE',
      `${name} 값에 다른 XML 요소가 들어 있습니다.`,
    );
  }
  return elements[0].textContent?.trim() ?? '';
}

function coordinate(point: Element, name: 'lat' | 'lon'): number {
  const value = point.getAttribute(name)?.trim();
  if (!value) {
    throw new GpxParseError(
      'MISSING_COORDINATE',
      '위도 또는 경도가 없는 기록 지점이 있습니다.',
    );
  }
  const number = DECIMAL_PATTERN.test(value) ? Number(value) : NaN;
  const validRange =
    name === 'lat'
      ? number >= -90 && number <= 90
      : number >= -180 && number < 180;
  if (!Number.isFinite(number) || !validRange) {
    throw new GpxParseError(
      'INVALID_COORDINATE',
      '위도 또는 경도의 형식·범위가 올바르지 않습니다.',
    );
  }
  return number;
}

function timestamp(value: string | null): number {
  if (!value) {
    throw new GpxParseError(
      'MISSING_TIME',
      '시각이 없는 기록 지점이 있습니다.',
    );
  }
  const match = TIME_PATTERN.exec(value);
  if (!match) {
    throw new GpxParseError(
      'INVALID_TIME',
      '시각에는 날짜·시간과 시간대(Z 또는 ±HH:MM)가 필요합니다.',
    );
  }
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] =
    match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  const offsetHours = Number(match[8] ?? 0);
  const offsetMinutes = Number(match[9] ?? 0);
  const milliseconds = Date.parse(value);
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth[month - 1] ||
    Number(hourText) > 23 ||
    Number(minuteText) > 59 ||
    Number(secondText) > 59 ||
    offsetHours > 14 ||
    offsetMinutes > 59 ||
    (offsetHours === 14 && offsetMinutes !== 0) ||
    !Number.isFinite(milliseconds)
  ) {
    throw new GpxParseError('INVALID_TIME', '유효하지 않은 날짜·시각입니다.');
  }
  return milliseconds;
}

function elevation(point: Element): number | null {
  const value = optionalText(point, 'ele');
  if (value === null) return null;
  const meters = DECIMAL_PATTERN.test(value) ? Number(value) : NaN;
  if (!Number.isFinite(meters)) {
    throw new GpxParseError(
      'INVALID_ELEVATION',
      '고도가 유효한 숫자가 아닙니다.',
    );
  }
  return meters;
}

/**
 * GPX XML 문자열을 원본 시각·좌표로 읽는다. File은 호출부에서 file.text()로 읽는다.
 * 트랙과 구간 경계를 보존하며 보간·거리·속도 계산이나 GPS 보정은 하지 않는다.
 * 실패 시 원본 위치·시각을 메시지에 포함하지 않는 GpxParseError를 던진다.
 */
export function parseGpx(xml: string): ParsedGpx {
  if (!xml.trim()) {
    throw new GpxParseError('EMPTY_INPUT', 'GPX 파일이 비어 있습니다.');
  }
  if (/<!DOCTYPE\s/i.test(xml)) {
    throw new GpxParseError(
      'UNSUPPORTED_DTD',
      'DTD가 포함된 XML은 지원하지 않습니다.',
    );
  }
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (
    document.documentElement.localName === 'parsererror' ||
    document.getElementsByTagNameNS(
      'http://www.mozilla.org/newlayout/xml/parsererror.xml',
      'parsererror',
    ).length ||
    document.getElementsByTagNameNS(
      'http://www.w3.org/1999/xhtml',
      'parsererror',
    ).length
  ) {
    throw new GpxParseError(
      'INVALID_XML',
      'GPX XML이 손상되었거나 올바르지 않습니다.',
    );
  }
  const root = document.documentElement;
  const version = root.getAttribute('version');
  if (
    root.localName !== 'gpx' ||
    !GPX_NAMESPACES.has(root.namespaceURI ?? '') ||
    (version !== '1.0' && version !== '1.1')
  ) {
    throw new GpxParseError(
      'UNSUPPORTED_GPX',
      'GPX 1.0·1.1 트랙 파일이 필요합니다.',
    );
  }

  const tracks = children(root, 'trk').map((track): GpxTrack => {
    let previousTimestamp: number | null = null;
    const segments = children(track, 'trkseg')
      .map((segment) => {
        const points: GpxPoint[] = [];
        for (const point of children(segment, 'trkpt')) {
          const lat = coordinate(point, 'lat');
          const lng = coordinate(point, 'lon');
          const timestampMs = timestamp(optionalText(point, 'time'));
          if (
            previousTimestamp !== null &&
            (timestampMs < previousTimestamp ||
              (timestampMs === previousTimestamp && points.length === 0))
          ) {
            throw new GpxParseError(
              'NON_INCREASING_TIME',
              '구간 경계의 시각이 중복되거나 이전 시각보다 이른 지점이 있습니다.',
            );
          }
          const elevationMeters = elevation(point);
          // Within a segment, keep the first valid point at each consecutive time.
          if (timestampMs === previousTimestamp) continue;
          previousTimestamp = timestampMs;
          points.push({ lat, lng, timestampMs, elevationMeters });
        }
        return points;
      })
      .filter((segment) => segment.length > 0);
    if (!segments.length) {
      throw new GpxParseError(
        'NO_TRACK_POINTS',
        '기록 지점이 없는 트랙이 있습니다.',
      );
    }
    return { name: optionalText(track, 'name'), segments };
  });
  if (!tracks.length) {
    throw new GpxParseError(
      'NO_TRACK_POINTS',
      '시간과 위치가 있는 트랙이 필요합니다. 경로·경유지만 있는 파일은 지원하지 않습니다.',
    );
  }
  return { tracks };
}
