import type { RuleFeatureDefinition } from '../ruleRegistry';
import { basicGeneralCommands } from './general';
import { basicNationCommands } from './nation';
import { basicCommandsConfigSchema, basicLedgerPart, BASIC_COMMANDS_FEATURE } from './state';

export const basicCommandsFeature: RuleFeatureDefinition = {
  key: BASIC_COMMANDS_FEATURE,
  requires: ['nation-strategy-v1', 'prepared-turns-v1', 'campaign-v1', 'lineage-v1'],
  conflicts: [],
  commandBindings: [...basicGeneralCommands, ...basicNationCommands].map((definition) => ({
    definition,
    sliceKeys: [],
  })),
  checkOrigin({ data }) {
    if (data !== undefined) basicCommandsConfigSchema.parse(data);
  },
  // 이름순으로 전략 대기 기능 다음에 실행되어 그 원장에 칸을 더한다.
  initReplayState(replay, { data }) {
    const part = basicLedgerPart(data);
    if (!part.basic) return replay;
    const { nationStrategy } = replay.state;
    if (!nationStrategy || nationStrategy.basic) throw new Error('기본 명령 원장을 초기화할 수 없습니다.');
    return { ...replay, state: { ...replay.state, nationStrategy: { ...nationStrategy, ...part } } };
  },
};
