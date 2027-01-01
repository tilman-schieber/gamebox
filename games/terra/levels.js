/* Terra: the thirty charts. Everything is in map units (360 × 500).
 *
 * land, isles and reefs are blobs: [x, y, rx, ry]. Land touches the edge, isles lie
 * in the fog, reefs slow the boat down.
 *   target  share of the fog to chart, in percent
 *   lines   how many lines there are; set with tools/balance.js
 *   speed   of the ghost ship, in units per second (the boat makes 120)
 *   hunt    0–1: how hard the ship steers at an open line, and how much faster that makes it
 *   rage    how much faster the ship gets per minute (0.3 = 30 %)
 *   fade    true if the ship slips into the fog, with only its lantern to be seen
 *   ships   1 or 2 */
(function () {
  'use strict';

  const SEAS = [
    { id: 'lantern', name: 'Lantern Bay' },
    { id: 'salt', name: 'Salt Reach' },
    { id: 'ember', name: 'Ember Isles' },
    { id: 'glass', name: 'Glass Straits' },
    { id: 'crown', name: 'The Drowned Crown' },
  ];

  const L = (sea, id, name, o) => Object.assign({
    sea, id, name, land: [], isles: [], reefs: [], target: 75, lines: 10, speed: 60, hunt: 0, rage: 0, fade: false, ships: 1,
  }, o);

  const LEVELS = [
    // Lantern Bay: one ship that drifts about, and soon takes notice
    L(0, 'first-light', 'First Light', { land: [[0, 500, 110, 90], [360, 0, 90, 70]], target: 70, speed: 52, lines: 5 }),
    L(0, 'long-shore', 'Long Shore', { land: [[0, 250, 70, 260]], target: 75, speed: 62, lines: 5 }),
    L(0, 'two-heads', 'Two Heads', { land: [[0, 180, 120, 50], [360, 330, 120, 50]], target: 75, speed: 70, lines: 6 }),
    L(0, 'watchful', 'Watchful Water', { land: [[180, 0, 120, 70]], target: 75, speed: 70, hunt: 0.35, lines: 6 }),
    L(0, 'the-hook', 'The Hook', { land: [[0, 0, 130, 90], [110, 120, 46, 60], [360, 500, 120, 80]], target: 78, speed: 76, hunt: 0.4, lines: 7 }),
    L(0, 'open-bay', 'Open Bay', { target: 80, speed: 80, hunt: 0.4, lines: 8 }),

    // Salt Reach: isles end a line early
    L(1, 'stepping-stones', 'Stepping Stones', { isles: [[120, 170, 24, 20], [245, 330, 26, 20]], speed: 82, hunt: 0.45, rage: 0.2, lines: 6 }),
    L(1, 'salt-pan', 'The Salt Pan', { land: [[0, 0, 110, 110], [360, 500, 110, 110]], isles: [[180, 250, 44, 34]], target: 78, speed: 88, hunt: 0.45, rage: 0.25, lines: 7 }),
    L(1, 'row-of-five', 'Row of Five', { isles: [[60, 250, 15, 13], [120, 244, 15, 13], [180, 252, 15, 13], [240, 246, 15, 13], [300, 250, 15, 13]], speed: 90, hunt: 0.5, rage: 0.25, lines: 7 }),
    L(1, 'impatient', 'Impatient Ghost', { land: [[360, 120, 80, 110]], isles: [[110, 350, 30, 24]], speed: 80, hunt: 0.5, rage: 0.7, lines: 7 }),
    L(1, 'ring', 'The Ring', { isles: [[180, 130, 26, 15], [285, 205, 17, 26], [285, 315, 17, 26], [180, 385, 26, 15], [75, 315, 17, 26], [75, 205, 17, 26]], target: 78, speed: 92, hunt: 0.5, rage: 0.3, lines: 8 }),
    L(1, 'white-gate', 'White Gate', { land: [[0, 250, 130, 34], [360, 250, 130, 34]], target: 80, speed: 96, hunt: 0.55, rage: 0.35, lines: 6 }),

    // Ember Isles: two ships; a line between them wins at once
    L(2, 'consort', 'The Consort', { land: [[0, 500, 120, 80]], ships: 2, speed: 70, hunt: 0.4, rage: 0.2, lines: 7 }),
    L(2, 'cinder-coast', 'Cinder Coast', { land: [[360, 250, 80, 200]], ships: 2, speed: 76, hunt: 0.45, rage: 0.25, lines: 7 }),
    L(2, 'twin-craters', 'Twin Craters', { isles: [[110, 150, 36, 30], [250, 350, 36, 30]], ships: 2, speed: 74, hunt: 0.4, rage: 0.25, lines: 7 }),
    L(2, 'chimney', 'The Chimney', { land: [[0, 140, 90, 130], [360, 140, 90, 130]], ships: 2, speed: 76, hunt: 0.45, rage: 0.25, lines: 7 }),
    L(2, 'hot-sand', 'Hot Sand', { land: [[180, 500, 150, 90]], isles: [[90, 160, 20, 20], [270, 160, 20, 20]], target: 78, ships: 2, speed: 76, hunt: 0.4, rage: 0.25, lines: 9 }),
    L(2, 'black-beach', 'Black Beach', { land: [[0, 0, 150, 110]], isles: [[230, 290, 40, 26]], target: 80, ships: 2, speed: 78, hunt: 0.45, rage: 0.25, lines: 9 }),

    // Glass Straits: reefs, and a ship that slips out of sight
    L(3, 'shallows', 'The Shallows', { reefs: [[180, 250, 110, 46]], speed: 94, hunt: 0.5, rage: 0.3, lines: 7 }),
    L(3, 'lantern-only', 'Lantern Only', { land: [[0, 320, 80, 120]], fade: true, speed: 98, hunt: 0.55, rage: 0.3, lines: 6 }),
    L(3, 'comb', 'The Comb', { reefs: [[70, 200, 22, 110], [180, 300, 22, 120], [290, 200, 22, 110]], speed: 96, hunt: 0.5, rage: 0.3, lines: 8 }),
    L(3, 'splinters', 'Splinters', { isles: [[95, 110, 18, 24], [255, 200, 22, 18], [110, 300, 20, 22], [265, 395, 24, 18]], fade: true, target: 78, speed: 96, hunt: 0.5, rage: 0.3, lines: 8 }),
    L(3, 'moat', 'The Moat', { isles: [[180, 250, 46, 50]], reefs: [[180, 155, 90, 26], [180, 345, 90, 26]], target: 78, speed: 100, hunt: 0.5, rage: 0.3, lines: 8 }),
    L(3, 'blind-strait', 'Blind Strait', { land: [[0, 250, 100, 170]], reefs: [[260, 130, 60, 40], [260, 390, 60, 40]], fade: true, target: 80, speed: 102, hunt: 0.55, rage: 0.3, lines: 8 }),

    // The Drowned Crown: everything together
    L(4, 'outer-wall', 'Outer Wall', { land: [[180, 0, 170, 60], [180, 500, 170, 60]], reefs: [[180, 250, 60, 60]], ships: 2, speed: 82, hunt: 0.45, rage: 0.3, lines: 10 }),
    L(4, 'five-points', 'Five Points', { isles: [[180, 95, 20, 20], [70, 200, 20, 20], [290, 200, 20, 20], [110, 370, 20, 20], [250, 370, 20, 20]], fade: true, target: 78, speed: 102, hunt: 0.5, rage: 0.35, lines: 9 }),
    L(4, 'sunken-hall', 'Sunken Hall', { land: [[0, 120, 80, 40], [360, 250, 80, 40], [0, 380, 80, 40]], reefs: [[250, 110, 50, 30], [110, 250, 50, 30], [250, 390, 50, 30]], target: 78, speed: 106, hunt: 0.55, rage: 0.35, lines: 8 }),
    L(4, 'last-bells', 'Last Bells', { isles: [[180, 250, 34, 28]], ships: 2, fade: true, target: 80, speed: 82, hunt: 0.45, rage: 0.3, lines: 11 }),
    L(4, 'throne', 'The Throne', { land: [[180, 500, 90, 120]], reefs: [[80, 220, 40, 70], [280, 220, 40, 70]], isles: [[180, 130, 30, 22]], target: 80, speed: 104, hunt: 0.5, rage: 0.35, lines: 10 }),
    L(4, 'whole-sea', 'The Whole Sea', { ships: 2, fade: true, isles: [[100, 130, 18, 18], [260, 370, 18, 18]], reefs: [[250, 130, 50, 40], [110, 370, 50, 40]], target: 82, speed: 84, hunt: 0.45, rage: 0.35, lines: 14 }),
  ];

  const TerraLevels = { SEAS, LEVELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = TerraLevels;
  if (typeof window !== 'undefined') window.TerraLevels = TerraLevels;
})();
