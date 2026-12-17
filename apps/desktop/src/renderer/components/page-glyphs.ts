import type { PageId } from '../navigation';
import type { GlyphName } from './glyph-name';

export const PAGE_GLYPHS: Readonly<Record<PageId, GlyphName>> = {
  home: 'home',
  meetings: 'meet',
  transcription: 'route',
  history: 'history',
  settings: 'sliders',
  privacy: 'shield',
};
