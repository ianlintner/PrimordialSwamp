import { describe, expect, it } from 'vitest';
import citationsData from '../../src/data/citations.json';
import enemiesData from '../../src/data/enemies.json';
import { DinosaurType } from '../../src/types/Dinosaur.types';
import { BiomeType } from '../../src/types/Encounter.types';
import { SUPPORTED_SPECIES } from '../../src/systems/Species';
import { SHIPPED_BIOMES } from '../../src/systems/Biomes';
import {
  BIOME_CITATIONS,
  CITATIONS,
  ENEMY_CITATIONS,
  SHIPPED_ENEMY_IDS,
  SPECIES_KIT_CITATIONS,
  formatCitationShort,
  formatFurtherReading,
  formatInspiration,
  getCitationsForBiome,
  getCitationsForEnemy,
  getCitationsForSpecies
} from '../../src/systems/Citations';

const KNOWN_IDS = new Set(citationsData.map((citation) => citation.id));

describe('citations data integrity', () => {
  it('ships the six new peer-reviewed papers with full bibliographic fields and no fabricated DOIs', () => {
    const expected: Record<string, { author: string; year: number; journal: string; pages: string; topic: string }> = {
      witton2010pterosaur_launch: { author: 'Witton, M.P., Habib, M.B.', year: 2010, journal: 'PLoS ONE', pages: 'e13982', topic: 'pterosaurs' },
      ostrom1978compsognathus: { author: 'Ostrom, J.H.', year: 1978, journal: 'Zitteliana', pages: '73-118', topic: 'compsognathus' },
      schoene2015deccan: { author: 'Schoene, B.', year: 2015, journal: 'Science', pages: '182-184', topic: 'volcanism' },
      vajda2001fern_spike: { author: 'Vajda, V.', year: 2001, journal: 'Science', pages: '1700-1702', topic: 'fern_spike' },
      lindgren2010mosasaur_swimming: { author: 'Lindgren, J.', year: 2010, journal: 'PLoS ONE', pages: 'e11998', topic: 'mosasaur' },
      benson2013pliosaur_skull: { author: 'Benson, R.B.J.', year: 2013, journal: 'PLoS ONE', pages: 'e65989', topic: 'pliosaur' }
    };
    for (const [id, fields] of Object.entries(expected)) {
      const paper = CITATIONS.find((citation) => citation.id === id);
      expect(paper, `paper ${id} exists`).toBeDefined();
      expect(paper!.author).toContain(fields.author);
      expect(paper!.year).toBe(fields.year);
      expect(paper!.title.length).toBeGreaterThan(20);
      expect(paper!.journal).toBe(fields.journal);
      expect(paper!.volume).toBeTruthy();
      expect(paper!.pages).toBe(fields.pages);
      expect((paper!.abstract as string).length).toBeGreaterThan(20);
      expect(paper!.topics).toContain(fields.topic);
      expect('doi' in paper!).toBe(false);
    }
  });

  it('has unique citation ids', () => {
    expect(CITATIONS.length).toBe(new Set(CITATIONS.map((c) => c.id)).size);
  });
});

describe('citation mapping coverage', () => {
  it('gives every supported species at least one resolvable citation', () => {
    expect(SUPPORTED_SPECIES.length).toBe(12);
    for (const id of SUPPORTED_SPECIES) {
      const ids = getCitationsForSpecies(id);
      expect(ids.length, `${id} has a citation`).toBeGreaterThanOrEqual(1);
      for (const citationId of ids) expect(KNOWN_IDS.has(citationId), `${citationId} resolves`).toBe(true);
    }
    expect(Object.keys(SPECIES_KIT_CITATIONS).length).toBe(12);
  });

  it('returns [] for unsupported or unknown species keys', () => {
    expect(getCitationsForSpecies(DinosaurType.THERIZINOSAURUS)).toEqual([]);
    expect(getCitationsForSpecies('not-a-species' as DinosaurType)).toEqual([]);
  });

  it('pins the exact species-kit mappings', () => {
    expect(getCitationsForSpecies(DinosaurType.DEINONYCHUS)).toEqual(['fowler2011sickle_claw_function', 'prum2002evolution_feathers']);
    expect(getCitationsForSpecies(DinosaurType.PTERANODON)).toEqual(['witton2010pterosaur_launch']);
    expect(getCitationsForSpecies(DinosaurType.COMPSOGNATHUS)).toEqual(['ostrom1978compsognathus']);
    expect(getCitationsForSpecies(DinosaurType.TROODON)).toEqual(['schmitz2011dinosaur_activity_patterns', 'choiniere2021nocturnal_dinosaurs']);
  });

  it('gives all three shipped biomes a resolvable citation and normalizes parked biomes', () => {
    expect(SHIPPED_BIOMES.length).toBe(3);
    expect(Object.keys(BIOME_CITATIONS).length).toBe(3);
    for (const biome of SHIPPED_BIOMES) {
      const ids = getCitationsForBiome(biome);
      expect(ids.length, `${biome} has a citation`).toBeGreaterThanOrEqual(1);
      for (const citationId of ids) expect(KNOWN_IDS.has(citationId), `${citationId} resolves`).toBe(true);
    }
    expect(getCitationsForBiome(BiomeType.COASTAL_WETLANDS)).toEqual(['ibrahim2020spinosaurus_sail', 'arbour2016ankylosaurid_armor']);
    expect(getCitationsForBiome(BiomeType.VOLCANIC_HIGHLANDS)).toEqual(['schoene2015deccan', 'vajda2001fern_spike']);
    expect(getCitationsForBiome('forest' as BiomeType)).toEqual(getCitationsForBiome(BiomeType.COASTAL_WETLANDS));
    expect(getCitationsForBiome(undefined)).toEqual(getCitationsForBiome(BiomeType.COASTAL_WETLANDS));
  });

  it('covers all 33 enemies.json ids and resolves every referenced citation', () => {
    expect(enemiesData.length).toBe(33);
    expect(SHIPPED_ENEMY_IDS.length).toBe(33);
    expect(Object.keys(ENEMY_CITATIONS).length).toBe(33);
    for (const id of SHIPPED_ENEMY_IDS) {
      expect(Object.prototype.hasOwnProperty.call(ENEMY_CITATIONS, id), `mapping for ${id}`).toBe(true);
      for (const citationId of ENEMY_CITATIONS[id]) {
        expect(KNOWN_IDS.has(citationId), `${citationId} resolves for ${id}`).toBe(true);
      }
    }
  });

  it('pins the exact marine-reptile and unrepresented-fauna mappings', () => {
    expect(getCitationsForEnemy('mosasaurus')).toEqual(['lindgren2010mosasaur_swimming']);
    expect(getCitationsForEnemy('kronosaurus')).toEqual(['benson2013pliosaur_skull']);
    expect(getCitationsForEnemy('liopleurodon')).toEqual(['benson2013pliosaur_skull']);
    expect(getCitationsForEnemy('sarcosuchus')).toEqual(['erickson2012feeding_biomechanics', 'seymour2013dinosaur_homeothermy']);
    for (const id of ['dimetrodon', 'megalodon', 'didelphodon', 'repenomamus', 'titanomyrma', 'meganeuropsis', 'arthropleura', 'archelon', 'terror_bird']) {
      expect(getCitationsForEnemy(id), `${id} has no link`).toEqual([]);
    }
  });

  it('formats short author-year lines and honest empty states', () => {
    expect(formatCitationShort('ostrom1978compsognathus')).toBe('Ostrom (1978)');
    expect(formatCitationShort('missing')).toBe('Curated field-guide record');
    expect(formatFurtherReading([])).toBe('Further reading: Curated field-guide record');
    expect(formatFurtherReading(['ostrom1978compsognathus'])).toBe('Further reading: Ostrom (1978)');
    expect(formatInspiration(getCitationsForSpecies(DinosaurType.DEINONYCHUS))).toBe('Inspiration: Fowler (2011)');
    expect(formatInspiration([])).toBe('Inspiration: Curated field-guide record');
  });
});
