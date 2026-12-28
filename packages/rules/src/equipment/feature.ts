import { toWorldState } from '../model/world';
import type { RuleFeatureDefinition } from '../ruleRegistry';
import { equipmentConfigSchema } from './config';
import { initialEquipment, readEquipmentState } from './state';
import { equipmentTrade } from './trade';

// 원생성에 명시한 카탈로그로 시작한다. 시작 주인을 적은 월드가 아니면 아무도 장비를 지니지 않는다.
export const equipmentFeature: RuleFeatureDefinition = {
  key: 'equipment-v1',
  requires: ['five-stats', 'campaign-v1', 'logistics-v1'],
  conflicts: [],
  commandBindings: [{ definition: equipmentTrade, sliceKeys: [] }],
  checkOrigin({ initial, data }) {
    if (Object.hasOwn(initial, 'equipment')) throw new Error('장비는 빈 장착 상태에서 시작합니다.');
    readEquipmentState(initialEquipment(equipmentConfigSchema.parse(data)), toWorldState(initial));
  },
  initReplayState(replay, { data }) {
    if (Object.hasOwn(replay.state, 'equipment')) throw new Error('장비 초기화가 중복됐습니다.');
    return {
      ...replay,
      state: { ...replay.state, equipment: initialEquipment(equipmentConfigSchema.parse(data)) },
    };
  },
};
