import type { LngLat } from './routeMap';

/**
 * V-World, the map of the Korean government: building register, road-name addresses, place names, satellite pictures.
 * Needs a key (see .env.example) that works only on the web address it was made for, port included: on another one
 * V-World answers that the key is wrong, sometimes only after a few right answers. Without a key the map still works,
 * with fewer buildings and no satellite pictures. Kakao and Naver maps don't allow reusing what they return.
 */
export const VWORLD_KEY = import.meta.env.VITE_VWORLD_KEY as string | undefined;
export const VWORLD_CREDIT = '국토교통부 브이월드';

export type Ring = number[][];
/** West, south, east, north in degrees. */
export type Box = [number, number, number, number];

/** Median of measured height / floors in the register (3.8 around 제주대, 4.1 in 여의도). */
export const FLOOR_METRES = 3.9;

export interface OfficialBuilding {
  ring: Ring;
  /** Metres; 0 = the register doesn't say. */
  height: number;
  name: string;
}

export interface Place {
  name: string;
  at: LngLat;
}

interface Answer<Result> {
  response: {
    status: string;
    error?: { text: string };
    page?: { total: string };
    result?: Result;
  };
}

type Buildings = {
  featureCollection: {
    features: {
      geometry: { type: string; coordinates: unknown };
      properties: Record<string, string>;
    }[];
  };
};

type Places = {
  items: { title: string; point: { x: string; y: string } }[];
};

const ANSWER_LIMIT_MS = 15_000;
let asked = 0;

/** V-World sends no CORS header but answers as JSONP: the answer is a script that calls the function we name. */
function ask<Result>(
  path: string,
  query: Record<string, string>,
): Promise<Answer<Result>> {
  return new Promise((resolve, reject) => {
    const callback = `vworldAnswer${asked++}`;
    const script = document.createElement('script');
    const callbacks = window as unknown as Record<string, unknown>;
    const finish = () => {
      clearTimeout(timer);
      delete callbacks[callback];
      script.remove();
    };
    const fail = (reason: string) => {
      finish();
      reject(new Error(`V-World: ${reason}`));
    };
    const timer = setTimeout(() => fail('no answer'), ANSWER_LIMIT_MS);
    callbacks[callback] = (answer: Answer<Result>) => {
      finish();
      resolve(answer);
    };
    script.onerror = () => fail('request failed');
    script.src = `https://api.vworld.kr/req/${path}?${new URLSearchParams({
      ...query,
      service: path,
      format: 'json',
      crs: 'EPSG:4326',
      key: VWORLD_KEY ?? '',
      callback,
    })}`;
    document.head.append(script);
  });
}

/** The result, or null when there is nothing in that area. Throws with V-World's reason, such as a wrong key. */
function resultOf<Result>({ response }: Answer<Result>): Result | null {
  if (response.status === 'NOT_FOUND') return null;
  if (response.status !== 'OK' || !response.result) {
    throw new Error(`V-World: ${response.error?.text ?? response.status}`);
  }
  return response.result;
}

export function readBuildings(answer: Answer<Buildings>): OfficialBuilding[] {
  const features = resultOf(answer)?.featureCollection.features ?? [];
  return features.flatMap(({ geometry, properties }) => {
    const polygons = (
      geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [geometry.coordinates]
    ) as Ring[][];
    const { bld_nm, dong_nm, buld_nm, buld_nm_dc, height } = properties;
    const floors = Number(properties.grnd_flr ?? properties.gro_flo_co) || 0;
    return polygons.map((rings) => ({
      ring: rings[0],
      height: Number(height) || floors * FLOOR_METRES,
      name: [bld_nm || buld_nm, dong_nm || buld_nm_dc]
        .filter(Boolean)
        .join(' '),
    }));
  });
}

/** Every official building in the box (2 km² at most). The register comes first: it knows heights, the addresses only floors. */
export async function officialBuildings(box: Box): Promise<OfficialBuilding[]> {
  const found: OfficialBuilding[] = [];
  for (const layer of ['LT_C_BLDGINFO', 'LT_C_SPBD']) {
    for (let page = 1, pages = 1; page <= pages; page++) {
      const answer = await ask<Buildings>('data', {
        request: 'GetFeature',
        data: layer,
        size: '1000',
        page: String(page),
        geomFilter: `BOX(${box.join(',')})`,
        domain: location.origin,
      });
      found.push(...readBuildings(answer));
      pages = Number(answer.response.page?.total ?? 1);
    }
  }
  return found;
}

/** "제주대학교아라캠퍼스/제주대학교산학협력관" -> "산학협력관": the part of the place, without repeating whose it is. */
export function shortName(title: string): string {
  const [whole, ...parts] = title.split('/');
  const part = parts.pop();
  if (part === undefined) return whole.trim();
  for (let length = whole.length; length >= 4; length--) {
    const owner = whole.slice(0, length);
    if (part.length > length && part.startsWith(owner)) {
      return part.slice(length).trim();
    }
  }
  return part.trim();
}

/** The register leaves many campus buildings nameless; the place search knows those, and parks. */
const PLACE_WORDS = ['대학교', '공원'];
const MAX_PLACE_PAGES = 3;

export async function placeNames(box: Box): Promise<Place[]> {
  const found: Place[] = [];
  for (const word of PLACE_WORDS) {
    for (let page = 1, pages = 1; page <= pages; page++) {
      const answer = await ask<Places>('search', {
        request: 'search',
        version: '2.0',
        type: 'place',
        size: '1000',
        page: String(page),
        bbox: box.join(','),
        query: word,
      });
      for (const { title, point } of resultOf(answer)?.items ?? []) {
        // "whole/part" titles are buildings; the others are shops that only carry the word in their name.
        if (!title.includes('/') && !title.endsWith('공원')) continue;
        found.push({
          name: shortName(title),
          at: [Number(point.x), Number(point.y)],
        });
      }
      pages = Math.min(
        Number(answer.response.page?.total ?? 1),
        MAX_PLACE_PAGES,
      );
    }
  }
  return found;
}

export const satelliteTiles = (): string =>
  `https://api.vworld.kr/req/wmts/1.0.0/${encodeURIComponent(VWORLD_KEY ?? '')}/Satellite/{z}/{y}/{x}.jpeg`;
