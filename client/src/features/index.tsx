import type { BuildingFeature } from '@shared/types';
import type { ComponentType } from 'react';

/**
 * Tools that only some buildings get. (None right now: the graphing calculator, which started
 * here, is in every room.) To add one:
 *   1. add an id to BuildingFeature in shared/types.ts
 *   2. attach it to a building in shared/buildings.ts (FEATURES)
 *   3. register its component and label here
 */
export const FEATURE_LABELS: Partial<Record<BuildingFeature, string>> = {};

export const FEATURE_COMPONENTS: Partial<Record<BuildingFeature, ComponentType>> = {};
