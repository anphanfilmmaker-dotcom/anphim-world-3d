/**
 * paving-pattern.js
 * TSL Procedural Paving, Walkway Ribbon, Stone Grain, and Smooth-Min SDF Road Shaders.
 */
import {
  applyPavingTilesTSL,
  applyWalkwayRibbonPavingTSL,
  applyStoneGrainTSL,
  applyWalkwaySDFMaterialTSL,
  applyCarRoadSDFMaterialTSL,
  applyDistrictJunctionSDFMaterialTSL
} from './tsl-shaders/tsl-paving.js';

export function applyCampusPaving(P, courtMaterial, walkMaterial) {
  const cfg = P?.paving;
  if (!cfg?.tiles) return;
  applyPavingTilesTSL(courtMaterial, cfg.tileSize, cfg.courtStrength);
  applyPavingTilesTSL(walkMaterial, cfg.tileSize, cfg.walkStrength);
}

export const applyWalkwayRibbonPaving = applyWalkwayRibbonPavingTSL;
export const applyStoneGrain = applyStoneGrainTSL;
export const applyWalkwaySDFMaterial = applyWalkwaySDFMaterialTSL;
export const applyCarRoadSDFMaterial = applyCarRoadSDFMaterialTSL;
export const applyDistrictJunctionSDFMaterial = applyDistrictJunctionSDFMaterialTSL;
