// PSA card grading scale, condensed from PSA's published grading standards (psacard.com/gradingstandards).
// Descriptions are paraphrased summaries. Centering limits are the "larger side" percentage
// allowed: 55 means 55/45 or better.

export const PSA_GRADES = [10, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1];

const NAMES = { 10: 'GEM MT', 9: 'MINT', 8: 'NM-MT', 7: 'NM', 6: 'EX-MT', 5: 'EX', 4: 'VG-EX', 3: 'VG', 2: 'GOOD', 1.5: 'FR', 1: 'PR' };
const LONG = { 10: 'Gem Mint', 9: 'Mint', 8: 'Near Mint–Mint', 7: 'Near Mint', 6: 'Excellent–Mint', 5: 'Excellent', 4: 'Very Good–Excellent', 3: 'Very Good', 2: 'Good', 1.5: 'Fair', 1: 'Poor' };

export function gradeName(g) {
  if (NAMES[g]) return NAMES[g];
  return NAMES[Math.floor(g)] + '+';
}

export function gradeLongName(g) {
  if (LONG[g]) return LONG[g];
  return LONG[Math.floor(g)] + ' (half-point higher)';
}

/** [grade, max front %, max back %] */
export const CENTERING_LIMITS = [
  [10, 55, 75], [9, 60, 90], [8, 65, 90], [7, 70, 90], [6, 80, 90],
  [5, 85, 90], [4, 85, 90], [3, 90, 90], [2, 90, 90], [1.5, 90, 90],
];

export const GRADE_INFO = {
  10: 'Virtually perfect: four sharp corners, sharp focus, full original gloss and no staining. A slight print imperfection is tolerated only if it does not hurt eye appeal. Centering about 55/45 front, 75/25 back.',
  9: 'Superb card with only one minor flaw, such as a minor printing imperfection or slightly off-white borders. Centering about 60/40 front, 90/10 back.',
  8: 'Looks Mint at first glance; closer inspection may show the slightest fraying at one or two corners, a minor print imperfection and/or slightly off-white borders. Centering about 65/35 front, 90/10 back.',
  7: 'Slight surface wear visible on close inspection, slight fraying on some corners, print possibly slightly out of register; most gloss retained. Centering about 70/30 front, 90/10 back.',
  6: 'Visible surface wear or a print defect, a very light scratch, slightly graduated corner fraying, very slight edge notching and some gloss loss. Centering 80/20 front, 90/10 back.',
  5: 'Very minor corner rounding, more visible surface wear, minor edge chipping, several light scratches and more apparent gloss loss. Centering 85/15 front, 90/10 back.',
  4: 'Slightly rounded corners, noticeable but modest surface wear, light scuffing or scratches; a light crease may be visible. Centering 85/15 front, 90/10 back.',
  3: 'Some corner rounding, apparent surface wear, noticeable edge wear and much of the gloss lost; a crease may be visible. Centering 90/10.',
  2: 'Accelerated corner rounding, obvious surface wear, scratching, scuffing or light staining; several creases possible. Centering 90/10.',
  1.5: 'Extreme wear, heavy creases and advanced surface damage, but the card is fully intact. Centering about 90/10.',
  1: 'Eye appeal nearly gone: major creasing, missing pieces, extreme discoloration or warping.',
};

export const HALF_POINT_NOTE = 'PSA may add a half point (2.5 to 8.5) to cards showing high-end qualities within a grade, with a clear focus on centering. There is no 9.5.';

/**
 * Surface checklist. Each non-"none" answer caps the surface sub-grade at a value drawn uniformly
 * from [lo, hi] in the simulation, reflecting how PSA's descriptions treat that kind of flaw.
 */
export const CHECKLIST = [
  {
    id: 'crease', q: 'Any creases or bends?',
    hint: 'Hold the card under a lamp and look along it at a low angle. Creases catch the light as lines.',
    options: [['none', 'None'], ['light', 'Light crease or bend', 3.0, 4.4], ['heavy', 'Heavy, or several', 1.5, 2.6]],
  },
  {
    id: 'scratchFront', q: 'Scratches on the front (including the holo)?',
    hint: 'Tilt the card slowly under a single bright light; holo scratches show up as fine bright lines.',
    options: [['none', 'None'], ['faint', 'Faint, only when tilted', 8.0, 9.4], ['visible', 'Visible at normal angles', 5.8, 7.4], ['many', 'Many or deep', 3.5, 5.4]],
  },
  {
    id: 'scratchBack', q: 'Scratches or scuffs on the back?',
    hint: 'Check the blue back under the same tilted light.',
    options: [['none', 'None'], ['minor', 'Minor', 8.0, 9.3], ['visible', 'Noticeable', 5.5, 7.4]],
  },
  {
    id: 'dent', q: 'Dents or indentations?',
    hint: 'Pressure marks look like small dimples or lines that move when you tilt the card.',
    options: [['none', 'None'], ['small', 'Small, only when tilted', 5.5, 7.4], ['obvious', 'Obvious', 3.0, 4.9]],
  },
  {
    id: 'stain', q: 'Stains, ink marks or dirt?',
    hint: 'Includes fingerprints that do not wipe off.',
    options: [['none', 'None'], ['tiny', 'One tiny spot', 6.0, 8.4], ['visible', 'Noticeable', 2.5, 4.4]],
  },
  {
    id: 'print', q: 'Print defects (print lines, ink dots, misprints)?',
    hint: 'Factory print lines are common on modern holos; PSA treats minor ones mildly.',
    options: [['none', 'None'], ['minor', 'Minor', 8.6, 10], ['obvious', 'Obvious', 6.0, 7.9]],
  },
  {
    id: 'gloss', q: 'Surface gloss',
    hint: 'Compare with a pack-fresh card if you have one.',
    options: [['none', 'Full original gloss'], ['slight', 'Slightly dulled / light scuffing', 6.8, 8.4], ['worn', 'Dull and worn', 3.0, 5.4]],
  },
];
