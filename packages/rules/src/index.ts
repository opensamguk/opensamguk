export { providedRuleData } from './providedRuleData';
export { providedRuleKeys } from './providedRules';
// 순수 게임 규칙. DB, 네트워크, 파일, 현재 시각, Math.random을 쓰지 않는다 (lint로 막음).
export const RULESET_ID = 'opensamguk-mvp';
export * from './world/bootstrap';
export * from './world/preset';
export * from './world/options';
export * from './world/resources';
export * from './personnel/financeRates';
export { DEPARTURE, betrayals, formerNations } from './personnel/departure';
export { EXPULSION, expelFailure, expelledLine } from './personnel/expulsion';
export * from './general/statGrowth';
export {
  checkInitialNpcStatLimits,
  MAX_LEGACY_STARTING_NPC_STAT,
  MAX_STARTING_NPC_STAT,
} from './world/initialNpcStats';
export { cityRegionName, crewContext, crewTypeFailure } from './world/crewRequirements';
export {
  readOperationalMap,
  readOpeningCityProfile,
  attachOperationalKinds,
  operationalMapDisplay,
} from './world/map/stored';
export { checkOperationalProfile } from './world/map/profile';
export type { OperationalMapResource } from './world/map/operational';
export * from './clock/constants';
export {
  canDefend,
  defenseRequirements,
  DEFENSE_STANCES,
  DEFENSE_STANCE_FEATURE,
  DEFENSE_STANCE_KIND,
  defenseStanceInput,
  storedDefenseStance,
} from './battle/defenders';
export * from './clock/clock';
export * from './clock/admin';
export * from './admin/game';
export * from './admin/apply';
export * from './admin/settings';
export * from './clock/end';
export * from './clock/reset';
export {
  toWorldState,
  type JsonValue,
  type WorldExt,
  type WorldState,
  type DeepReadonly,
  type WorldView,
} from './model/world';
export * from './balance';
export * from './commands/types';
export * from './commands/effects';
export * from './commands/registry';
export { commandPlayerDocs } from './commands/playerDoc';
export {
  HERITAGE_BENEFITS_FEATURE,
  HERITAGE_BENEFIT_KIND,
  heritageBenefitInput,
  heritageBenefitNames,
  heritageBenefitCosts,
  battleHeritageBenefits,
  heritagePurchase,
  storedHeritageBenefits,
} from './heritage/benefits';
export { TROOP_FEATURE, readTroops } from './commands/ext/troop/state';
export { TROOP_ACTION_KIND, troopActionSchema, changeTroop, troopOf } from './commands/ext/troop/actions';
export { extSliceKeys, restoreExtState } from './commands/ext/state';
export { INTEL_FEATURE, intelRecordSchema, getIntelSliceSchema } from './commands/ext/intel/record';
export * from './monthly/index';
export * from './replay';
export {
  ORIGIN_CAPS,
  ARCHIVE_CAPS,
  CAPS_INPUT_OWNERS,
  parseCapsOrigin,
  selectSupportedCapabilities,
  capsResourceHashInput,
  validateCapsRecordedInput,
  startCapsReplay,
  applyCapsRecordedInput,
  runCapsReplayAction,
  type CapabilityDescriptor,
  type CapsOrigin,
  type CapabilitySelection,
} from './replayCapabilities';
export { selectWorldCapabilities, projectTreatyRows, type WorldCapabilities } from './capsWorld';
export * from './general/create';
export * from './general/fiveStats';
export * from './general/condition';
export * from './world/riceMarket';
export { commanderBattleModifiers, type CommanderBattleStats } from './general/fiveStatsBattle';
export * from './general/creationBlock';
export * from './supply';
export * from './commands/turn';
export * from './ranking';
export * from './npc';
export * from './advice/general';
export * from './policy';
export * from './monthly/warIncome';
export * from './battle/cityConflict';
export * from './policy/replay';
export * from './operation/calendar';
export * from './operation/timeline';
export * from './operation/forecast';
export * from './operation/suggest';
export {
  calculateTreatyFee,
  settleTreatyFees,
  meetsTreatyPeaceRequirement,
  canNpcAcceptTreaty,
  canRepresentTreatyProposal,
  TREATY_INPUTS,
  validateTreatyRecord,
  validateTreatyState,
  validateClosedTreatyRow,
  validateBrokenTreatyRow,
  validateNationTrustState,
  nextNationTrust,
  treatyBreakRecipients,
  decodeTreatyRecord,
  treatyRespondByTick,
  treatyClauseEndTick,
  type TreatyOptions,
  treatyOptions,
  rankedAidLimit,
  applyTreatyInput,
  settleTreaties,
  treatyClosures,
  quoteTreatyProposal,
  guideTreatyResponse,
  type TreatyAmounts,
  type TreatyFeeResult,
  type TreatyRelation,
  type TreatyWorldState,
  type TreatyQuoteCode,
  type TreatyQuoteResult,
  type TreatyResponseGuide,
  type TreatyResponseGuideCode,
} from './diplomacy/treaty';
export { EXPANDED_TREATY_FEATURE, type TreatyAidFailure } from './diplomacy/treatyClauses';
export type {
  TreatyClause,
  FirstTreatyClause,
  ConnectedTreatyClause,
  TreatyState,
  ClosedTreatyRow,
  BrokenTreatyRow,
  NationTrustState,
  TreatyBroken,
  TreatyBreakRejectCode,
  TreatyInput,
  TreatyApplied,
  TreatyRejectCode,
  TreatyRejected,
  TreatyRecord,
  TreatyRecordContext,
  TreatyClosure,
  TreatyApplyResult,
} from './diplomacy/treatyTypes';
export * from './battle/simulate';
export * from './season';
export {
  memberTitle,
  officerTitle,
  canManagePersonnel,
  canUseNationTurns,
  canExecuteNationCommand,
  nationCommandKeys,
  APPOINTABLE_OFFICER_LEVELS,
  isAppointableOfficerLevel,
} from './personnel/permissions';
export {
  PERSONNEL_INPUTS,
  PERSONNEL_QUEUED_KINDS,
  appointOfficer,
  applyPersonnelInput,
  validatePersonnelRecord,
  replayPersonnelInput,
  finishPersonnelStep,
  applyNationTurnsRecord,
  PersonnelInvariantError,
  assignmentRejectCost,
  ASSIGNMENT_REJECT_PERCENT,
} from './personnel';
export type {
  PersonnelInputKind,
  PersonnelRecordKind,
  PersonnelRejectCode,
  PersonnelRecordedInput,
  AppliedPersonnelInput,
  NationTurnsRecord,
  PendingPersonnelEvent,
  PersonnelInputContext,
  PersonnelInputOutcome,
  PersonnelStepResult,
  PersonnelRecordContext,
  OfficeTurns,
  OfficeRevisions,
  OfficeState,
  OfficeView,
  PersonnelChange,
  ClosedOffer,
  PersonnelLog,
} from './personnel';
export * from './tournament/bracket';
export * from './tournament/match';
export * from './tournament/season';
export { capitalNote, capitalPlan, CAPITAL_RULES } from './commands/capital';
export { developmentCost, developmentCostText, DEVELOPMENT_FACTORS } from './commands/developmentCost';
export * from './betting/payout';
export * from './betting/nation';
export * from './auction/resource';
export * from './auction/unique';
export * from './auction/uniqueSale';
export * from './contest/config';
export * from './contest/state';
export * from './contest/records';
export * from './contest/effects';
export * from './contest/text';
export * from './contest/actions';
export * from './contest/purse';
export * from './contest/settle';
export * from './contest/feature';
export * from './worldEvents/state';
export * from './worldEvents/scenario';
export * from './worldEvents/invasion';
export * from './worldEvents/feature';
export * from './affairs/candidateChoice';
export * from './affairs/candidates';
export * from './affairs/effects';
export * from './affairs/lottery';
export * from './affairs/input';
export {
  createCommandResolver,
  extensionCommands,
  createExtState,
  type EnabledCommands,
  type CommandResolver,
  type ExtInitContext,
  type ExtSlice,
} from './commands/resolve';
export {
  applyModifiers,
  type Modifier,
  type ModifierOp,
  type ModifierStage,
  type ModifierContext,
  type ModifierProvider,
  type BattleModifiers,
} from './modifiers';

export * from './ruleRegistry';
export { createRelationsData, readRelationsData, RELATIONS_FEATURE } from './relations/data';
export { readStoredRelations } from './relations/origin';
export { applyPersonnelInputStep } from './personnel/inputStep';
export { completePersonnelStep } from './personnel/step';
export type { PersonnelStepPacket } from './personnel/step';
export { runPersonnelMonth } from './personnel/monthStep';
export type { PersonnelMonthResult } from './personnel/monthStep';
export { updateResidenceAnchors } from './personnel/residence';
export * from './commands/ext/intel/record';
export { trade, findTradeRoutes, type TradeRoute } from './commands/trade';
export { resolverForRuleFeatures } from './ruleCommands';

export * from './campaign/retinue';
export * from './campaign/state';
export { campaignDefenders, tacticalBattleReports } from './campaign/attack';
export * from './campaign/relationships';
export * from './campaign/record';
export * from './campaign/unitInputs';
export * from './campaign/orderTypes';
export * from './campaign/orders';
export { campaignArmyTypes, validateCampaignRecord } from './campaign/feature';
export { commandStatPreview, type CommandStatPreview } from './commands/statPreview';
export * from './cityResources/state';
export { initialCityRuins, readCityRuins, RUIN_PERCENT, type CityRuinsState } from './cityScale/state';
export * from './cityResources/input';
export { canExecuteCityNationCommand } from './cityResources/commands';
export * from './clock/createRequest';
export * from './logistics/state';
export * from './logistics/origin';
export * from './equipment/config';
export * from './equipment/state';
export * from './equipment/origin';
export * from './equipment/stats';
export {
  TREATMENT_TOOL,
  MORALE_TOOL,
  availableEquipmentTools,
  availableRareEquipmentTools,
  allEquipmentTools,
  hasTreatmentTool,
  hasMoraleTool,
  hasRareEquipment,
  rareEquipment,
  equipmentTools,
  toolSaleProceeds,
} from './equipment/config';
export { STANDARD_EQUIPMENT_CONFIG } from './equipment/catalog';
export * from './logistics/ledger';
export * from './logistics/consumption';
export {
  applyLogisticsInput,
  findLogisticsPath,
  logisticsInputSchema,
  settleLogisticsMonthly,
  type LogisticsInput,
} from './logistics/operations';
export { logisticsResultSchema, validateLogisticsRecord } from './logistics/feature';
export * from './governance/config';
export * from './governance/state';
export * from './governance/actions';
export * from './governance/ledger';
export * from './governance/origin';
export * from './governance/visibility';
export { reconcileGovernance, assertGovernanceFinal } from './governance/reconcile';
export * from './nationLifecycle/state';
export { settleNationLifecycleMonthly } from './nationLifecycle/monthly';
export { readStoredNationLifecycle } from './nationLifecycle/origin';
export type { NationLifecycleEffects } from './nationLifecycle/operations';
export { governanceResultSchema, validateGovernanceRecord } from './governance/feature';
export * from './general/sex';
export * from './general/removal';
export * from './lineage/config';
export * from './lineage/state';
export * from './lineage/origin';
export * from './lineage/invariants';
export * from './lineage/eligibility';
export * from './lineage/actions';
export * from './lineage/preview';
export * from './lineage/visibility';
export * from './lineage/history';
export * from './personnel/assignmentRows';
export * from './personnel/residentOffice';
export * from './personnel/staffOffices';
export * from './personnel/cityOfficeVolunteers';
export * from './heritage/specialty';
export { openCombatTrait } from './basicCommands/growth';
export * from './heritage/turnTime';
export * from './heritage/statReset';
export * from './lineage/control';
export { reconcileLineage } from './lineage/reconcile';
export * from './lineage/monthly';
export { lineageResultSchema, lineageRejectionSchema, validateLineageRecord } from './lineage/feature';
export * from './heritage/constants';
export * from './heritage/allocation';
export * from './heritage/activity';
export * from './heritage/awards';
export * from './heritage/refund';
export * from './heritage/creation';
export * from './heritage/birth';
export { heritageFeatureDataSchema } from './heritage/feature';
export * from './clock/featureProfile';
export * from './entry/possess';
export * from './entry/roles';
export * from './stratagemCards/config';
export * from './world/resourceKey';
export * from './stratagemCards/state';
export * from './stratagemCards/origin';
export * from './stratagemCards/view';
export * from './stratagemCards/actions';
export * from './review/schema';
export * from './review/ledger';
export * from './review/lines';
export * from './review/settle';
export * from './review/events';
export { reputationFeature } from './review/feature';
export * from './stratagemCards/resolver';
export {
  readStratagemCardsConfig,
  stratagemCardsResultSchema,
  validateStratagemCardsRecord,
} from './stratagemCards/feature';
export {
  readNationStrategy,
  strategyMonth,
  STRATEGY_KEYS,
  initialNationStrategy,
  NATION_STRATEGY_FEATURE,
  type NationStrategyState,
} from './nationStrategy/state';
export { readStoredNationStrategy } from './nationStrategy/origin';
export { diplomaticAidMonths } from './diplomacy/cooldown';
export {
  basicCommandsConfigSchema,
  basicEnabled,
  basicLedgerPart,
  BASIC_COMMANDS_FEATURE,
  diplomacyBlockedMonths,
} from './basicCommands/state';
export { basicGeneralCommands, BASIC_GENERAL_RULES } from './basicCommands/general';
export {
  basicNationCommands,
  BASIC_NATION_KEYS,
  BASIC_NATION_RULES,
  canExecuteBasicNationCommand,
  COUNTER_TARGETS,
  NATION_COLORS,
} from './basicCommands/nation';
export {
  readPreparedTurns,
  initialPreparedTurns,
  PREPARED_TURNS_FEATURE,
  type PreparedTurnsState,
} from './preparedTurns/state';
export { readStoredPreparedTurns } from './preparedTurns/origin';
export {
  readNationResearch,
  initialNationResearch,
  NATION_RESEARCH_FEATURE,
  type NationResearchState,
} from './nationResearch/state';
export { readStoredNationResearch } from './nationResearch/origin';
export { canExecuteResearchNationCommand } from './nationResearch/commands';

export { COURT_RANK_FEATURE, courtAbilityRequirement, nationRank } from './personnel/nationRank';
export {
  courtOfficeTitle,
  localOfficeTitle,
  officeNote,
  seatTitle,
  staffOfficeInfo,
  type LocalOfficeLevel,
  type OfficeNote,
  type StaffOfficeKey,
} from './personnel/officeNames';

export { previewMarchSupply, buildSupplyLedger, supplyCellCost, marchForce } from './campaign/supply';

export { campaignAttackingUnits } from './campaign/attack';

export { verifySupplyLedger } from './campaign/supply';
export * from './personnel/proposals';

export {
  countyDetached,
  captureCounties,
  assignCountyParents,
  countyTaxDestination,
  countyUndefended,
} from './cityAffiliation';
export { commandMoveTargets, commandAttackTargets } from './commandPaths';
export * from './tactical/state';
export * from './tactical/battle';
export * from './tactical/world';
export * from './tactical/input';
export * from './tactical/clock';

export { storedGeneralStats, generalStats, pledgeChance } from './general/fiveStats';

export { cityLandInfo, readCityLand } from './construction/land';
export { BUILDINGS } from './construction/catalog';

export { initialCityUpgrade, CITY_UPGRADE_FEATURE, cityUpgradeConfigSchema } from './cityUpgrade/state';
export {
  cityUpgradeInfo,
  canExecuteCityUpgradeCommand,
  shiftCityLandTurns,
  CITY_UPGRADE_RULES,
} from './cityUpgrade/upgrade';

export { cityUpgradeCommands } from './cityUpgrade/commands';
export { nationPhilosophy, nationPhilosophyEffects } from './personnel/nationPhilosophy';
export { researchEra } from './nationResearch/era';

export {
  NPC_NATION_POLICY_FEATURE,
  NPC_NATION_POLICY_KIND,
  npcNationPolicy,
  npcGeneralCommands,
  npcNationCommands,
  npcNationPolicyInput,
  npcNationPolicySchema,
  npcPolicyLimits,
  storedNpcNationPolicy,
} from './npc/policy';
export {
  NATION_DELEGATION_KIND,
  nationDelegation,
  nationDelegationInput,
  DEFAULT_NATION_DELEGATION,
} from './npc/delegation';
export { isAffairsMonth } from './npc/affairs';
export type { NationDelegation } from './basicCommands/state';

export {
  NATION_RESTRICTIONS_FEATURE,
  NATION_RESTRICTIONS_KIND,
  NATION_RESTRICTIONS_MIN_OFFICE,
  nationRestrictions,
  nationRestrictionsInput,
  storedNationRestrictions,
  changeNationRestrictions,
} from './personnel/nationRestrictions';

export { INACTIVE_REMOVAL_FEATURE, generalRemovalTick, inactiveRemovalTick } from './policy/inactiveRemoval';

export { generalPersonalityChoices, personalityEffects } from './general/personality';
export { equipmentBattleEffects, regularEquipmentBattleDescription } from './equipment/battle';

export {
  GENERAL_PROFICIENCY_FEATURE,
  proficiencyByArmType,
  proficiencyGrade,
  storedGeneralProficiency,
} from './general/proficiency';

export {
  combatSpecialty,
  combatSpecialtyKey,
  combatSpecialtyNames,
  commandLeadership,
  fightingSpecialty,
  storedBattleWins,
} from './general/combatSpecialty';
export { domesticSpecialty } from './general/domesticSpecialty';

export * from './clash/index';
