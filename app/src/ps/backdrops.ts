// Settings › Background: what sits behind Schedule, Sleep and Settings. Home always shows the room.
import carpet from './assets/carpet-tile.webp';
import linen1 from './assets/linen-1.webp';
import linen2 from './assets/linen-2.webp';
import linen3 from './assets/linen-3.webp';
import linen4 from './assets/linen-4.webp';
import linen5 from './assets/linen-5.webp';

export type Backdrop = { id: string; name: string; about: string; image?: string };

export const CARPET = carpet;

export const BACKDROPS: Backdrop[] = [
  { id: 'carpet', name: 'Carpet', about: 'The bedroom floor, carried down the page' },
  { id: 'linen-1', name: 'Pillow', about: 'Charcoal linen pillow', image: linen1 },
  { id: 'linen-2', name: 'Silk sheet', about: 'Charcoal sheet with soft creases', image: linen2 },
  { id: 'linen-3', name: 'Silk folds', about: 'Charcoal sheet with deeper folds', image: linen3 },
  { id: 'linen-4', name: 'Duvet', about: 'Puffy charcoal duvet', image: linen4 },
  { id: 'linen-5', name: 'Duvet, soft', about: 'Puffy duvet, softer light', image: linen5 },
];

export const backdropById = (id: string) => BACKDROPS.find((b) => b.id === id) ?? BACKDROPS[0];
