import type { Map } from 'maplibre-gl';

const WATER = '#b3d2ee';

/**
 * Turns down the colours of OpenFreeMap's liberty style, so the course is the loudest thing on the map.
 * Layers are told apart by name; one that liberty renames or adds later just keeps a plain look.
 */
export function calmStyle(map: Map): void {
  for (const { id, type } of map.getStyle().layers) {
    // Layer names are only known at run time, so the typed setters can't check these pairs.
    const set = (property: string, value: unknown) =>
      map.setPaintProperty(id, property as never, value as never);
    const hide = () => map.setLayoutProperty(id, 'visibility', 'none');

    if (type === 'background') {
      set('background-color', '#eceeed');
    } else if (type === 'fill' && id === 'water') {
      set('fill-color', WATER);
    } else if (
      type === 'fill' &&
      /^(park|landcover_(wood|grass|wetland)|landuse_(pitch|track|cemetery))$/.test(
        id,
      )
    ) {
      set('fill-color', /pitch|track/.test(id) ? '#bcd6b0' : '#cfe3c4');
      set('fill-opacity', 1);
      set('fill-pattern', undefined);
    } else if (type === 'line' && /^waterway_(river|other|tunnel)/.test(id)) {
      set('line-color', WATER);
    } else if (type === 'line' && /path_pedestrian$/.test(id)) {
      set('line-color', '#dccfb2');
      set('line-width', 2);
      set('line-dasharray', undefined);
    } else if (
      type === 'line' &&
      !/rail|arrow|boundary|park_outline/.test(id)
    ) {
      set('line-color', /_casing$/.test(id) ? '#d3d8d9' : '#ffffff');
    } else if (
      type === 'symbol' &&
      !/poi|shield|airport|arrow|name-path|name-minor|country|state/.test(id)
    ) {
      map.setLayoutProperty(id, 'text-field', [
        'coalesce',
        ['get', 'name:ko'],
        ['get', 'name'],
      ]);
      set('text-color', /water/.test(id) ? '#4f84b5' : '#59636a');
      set('text-halo-color', '#ffffff');
      set('text-halo-width', 1.6);
    } else {
      hide();
    }
  }
}
