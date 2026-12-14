import { describe, it, expect } from 'vitest';
import biomesData from '@/data/biomes.json';
import { DinosaurType, DinosaurRole } from '@/types/Dinosaur.types';
import { NodeType, BiomeType } from '@/types/Encounter.types';

describe('Type Enums', () => {
  describe('DinosaurType', () => {
    it('should have all expected dinosaur types', () => {
      expect(DinosaurType.DEINONYCHUS).toBe('deinonychus');
      expect(DinosaurType.ANKYLOSAURUS).toBe('ankylosaurus');
      expect(DinosaurType.PTERANODON).toBe('pteranodon');
      expect(DinosaurType.TYRANNOSAURUS).toBe('tyrannosaurus');
      expect(DinosaurType.PACHYCEPHALOSAURUS).toBe('pachycephalosaurus');
      expect(DinosaurType.COMPSOGNATHUS).toBe('compsognathus');
    });

    it('should have 16 dinosaur types', () => {
      const count = Object.keys(DinosaurType).length;
      expect(count).toBe(16);
    });
  });

  describe('DinosaurRole', () => {
    it('should have all expected roles', () => {
      expect(DinosaurRole.HUNTER).toBe('hunter');
      expect(DinosaurRole.TANK).toBe('tank');
      expect(DinosaurRole.SCOUT).toBe('scout');
      expect(DinosaurRole.POWERHOUSE).toBe('powerhouse');
      expect(DinosaurRole.SPECIALIST).toBe('specialist');
      expect(DinosaurRole.SWARM).toBe('swarm');
    });
  });

  describe('NodeType', () => {
    it('should have all expected node types', () => {
      expect(NodeType.COMBAT).toBe('combat');
      expect(NodeType.RESOURCE).toBe('resource');
      expect(NodeType.EVENT).toBe('event');
      expect(NodeType.SPECIAL).toBe('special');
      expect(NodeType.ELITE).toBe('elite');
      expect(NodeType.BOSS).toBe('boss');
      expect(NodeType.REST).toBe('rest');
    });

    it('should have 7 node types', () => {
      const count = Object.keys(NodeType).length;
      expect(count).toBe(7);
    });
  });

  describe('BiomeType', () => {
    it('should have all expected biomes', () => {
      expect(BiomeType.COASTAL_WETLANDS).toBe('coastal_wetlands');
      expect(BiomeType.FERN_PRAIRIES).toBe('fern_prairies');
      expect(BiomeType.VOLCANIC_HIGHLANDS).toBe('volcanic_highlands');
      expect(BiomeType.TAR_PITS).toBe('tar_pits');
      expect(BiomeType.ANCIENT_FOREST).toBe('ancient_forest');
      expect(BiomeType.INLAND_SEA).toBe('inland_sea');
    });

    it('should have 6 biome types matching the JSON catalog exactly', () => {
      const count = Object.keys(BiomeType).length;
      expect(count).toBe(6);
      expect(new Set(Object.values(BiomeType))).toEqual(
        new Set(biomesData.map((biome) => biome.id))
      );
      expect(biomesData).toHaveLength(6);
    });
  });
});
