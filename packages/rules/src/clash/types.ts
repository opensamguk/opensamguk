// 여섯 국면 전투의 공개 형과 함수 서명 (AC-INT-31-5). 규칙의 근거는 docs/design/game-plan.md 5절과 6절이다.
// 모든 수치는 정수다. 이름 끝의 단위: Pm = 천분율(1000이 1배), Bp = 만분율(10000이 전부).

export type ClashMode = 'field' | 'siege';
export type ClashSide = 'attack' | 'defend';
/** 싸움터. 들판, 산길, 나루, 비는 야전이고 성은 공성이다. */
export type ClashGround = 'plain' | 'mountain' | 'ford' | 'rain' | 'castle';

/** 돌격, 사격, 방진, 유인, 우회. 양쪽이 같은 다섯 전법을 쓴다. */
export type FieldMove = 'charge' | 'volley' | 'phalanx' | 'feint' | 'detour';
/** 운제, 충차, 정란, 땅굴, 정비 */
export type SiegeAttackMove = 'ladder' | 'ram' | 'tower' | 'tunnel' | 'rest';
/** 화공, 낙석, 방벽, 참호, 출격 */
export type SiegeDefendMove = 'fireArrows' | 'millstone' | 'innerWall' | 'counterTunnel' | 'sortie';
export type ClashMove = FieldMove | SiegeAttackMove | SiegeDefendMove;
/** 고유 전법의 칸. 주력 병종의 전법과 대장의 전투 특기로 여는 전법이다(docs/design/game-plan.md 6.7절). */
export type SignatureSlot = 'corps' | 'talent';
/** 한 국면에 고르는 것. 기본 전법 다섯 가운데 하나이거나 고유 전법의 칸이다. */
export type ClashChoice = ClashMove | SignatureSlot;
/** 내정에서 갖추어 두어야 열리는 공성의 전법 */
export type SiegePreparation = Exclude<SiegeAttackMove, 'rest'> | Exclude<SiegeDefendMove, 'sortie'>;

export interface ClashCommander {
  name: string;
  /** 통솔, 0~100 */
  leadership: number;
  /** 무력, 0~100 */
  strength: number;
  /** 지력, 0~100 */
  intel: number;
  /** 특기가 어느 전법을 몇 천분율만큼 세게 하는지. 예: { name: '돌격', move: 'charge', bonusPm: 100 } */
  talents?: ClashTalent[];
}
export interface ClashTalent {
  name: string;
  move: ClashMove;
  /** -500~500 */
  bonusPm: number;
}
/** 전법 하나를 맡은 부장(휘하 장수). 규칙은 docs/design/game-plan.md 6.5절이다. */
export interface ClashAide {
  /** 한쪽 안에서 겹치지 않는 번호. 월드에서는 장수 번호를 쓴다. */
  id: number;
  name: string;
  /** 통솔, 무력, 지력, 0~100 */
  leadership: number;
  strength: number;
  intel: number;
  /** 맡은 전법. 다치지 않은 동안 능력에 따라 최대 12% 세진다. */
  move: ClashMove;
}
/** 병종 구성. 비율만 쓰므로 명수로도 백분율로도 넣을 수 있다. 빠뜨리면 보병, 궁병, 기병이 고르다. */
export interface ClashCorps {
  infantry: number;
  archers: number;
  cavalry: number;
  /** 창극병. 방진에서 보병과 함께 센다. */
  pikes?: number;
  /** 병기를 다루는 군사. 어느 기본 전법도 세게 하지 않는다. */
  engines?: number;
}

export interface ClashArmySetup {
  commander: ClashCommander;
  /** 이 싸움을 시작할 때의 명수, 1 이상 */
  troops: number;
  /** 0~100. 빠뜨리면 80 */
  morale?: number;
  corps?: ClashCorps;
  /** 가장 많이 데려간 병종의 번호. 병종 전법을 연다. */
  crewTypeId?: number;
  /** 대장의 전투 특기 이름. 특기 전법을 연다. */
  specialty?: string;
  /** 공성에서 갖춘 것. 빠뜨리면 자기 쪽의 네 가지를 모두 갖춘 것으로 본다. 야전에서는 쓰지 않는다. */
  preparations?: SiegePreparation[];
  /** 0~3명. 번호나 맡은 전법이 겹치거나 그쪽이 쓸 수 없는 전법을 맡기면 Error */
  aides?: ClashAide[];
}
export interface ClashSetup {
  /** 같은 씨앗과 같은 수면 결과가 같다. 화면에 내보내지 않는다. */
  seed: string;
  mode: ClashMode;
  /** 야전은 빠뜨리면 plain. 공성은 언제나 castle이다. */
  ground?: ClashGround;
  attack: ClashArmySetup;
  defend: ClashArmySetup;
  /** 공성을 시작할 때 남은 성벽, 1~10000. 빠뜨리면 10000 */
  wallBp?: number;
}

export interface ClashArmy {
  commander: Required<ClashCommander>;
  /** 지금 명수와 시작할 때의 명수. 남은 비율은 troops / startTroops */
  troops: number;
  startTroops: number;
  /** 0~100 */
  morale: number;
  corps: Required<ClashCorps>;
  crewTypeId: number | null;
  specialty: string | null;
  /** 이 싸움에서 이미 쓴 고유 전법 */
  usedSignatures: SignatureSlot[];
  /** 공성에서 갖춘 것. 야전은 빈 목록 */
  preparations: SiegePreparation[];
  /** 앞장선 국면을 크게 지면 다치고, 이 싸움이 끝날 때까지 덤이 사라진다. */
  aides: (Required<ClashAide> & { wounded: boolean })[];
  /** 앞 국면에 쓴 전법. 이번 국면에는 쉰다. */
  lastMove: ClashMove | null;
}

/** 진 까닭. 병력, 사기, 전선, 성벽, 여섯 국면이 끝난 뒤의 판정 */
export type ClashEndReason = 'troops' | 'morale' | 'front' | 'wall' | 'time';
export interface ClashResult {
  winner: ClashSide;
  reason: ClashEndReason;
}

/** 끝난 국면의 기록. 두 전법은 함께 편 뒤에만 여기 남는다. */
export interface ClashRound {
  /** 1~6 */
  round: number;
  attackMove: ClashMove;
  defendMove: ClashMove;
  /** 고유 전법을 썼으면 그 칸. 위의 전법은 그 고유 전법이 따르는 기본 전법이다. */
  attackSignature: SignatureSlot | null;
  defendSignature: SignatureSlot | null;
  /** 이 국면을 이긴 쪽. 비기면 null(야전의 같은 전법, 공성의 출격과 만난 충차, 정란, 땅굴) */
  winner: ClashSide | null;
  /** 잃은 명수. 정비로 되찾으면 음수 */
  attackLoss: number;
  defendLoss: number;
  attackMorale: number;
  defendMorale: number;
  /** 전선이 움직인 만큼. 양수면 공격이 밀었다. 공성은 0 */
  frontBp: number;
  /** 성벽이 변한 만큼. 음수면 무너졌다. 야전은 0 */
  wallBp: number;
  /** 기록에 쓰는 한 문장 */
  text: string;
}

/** 서버만 갖는 상태. JSON으로 저장한다. 화면에는 viewClash의 결과만 보낸다. */
export interface ClashState {
  version: 1;
  seed: string;
  mode: ClashMode;
  ground: ClashGround;
  /** 다음에 펼 국면, 1~6. 끝난 뒤에는 마지막으로 편 국면에 머문다. */
  round: number;
  attack: ClashArmy;
  defend: ClashArmy;
  /** 0이면 공격 진영, 10000이면 수비 진영까지 밀렸다. 5000에서 시작한다. 공성은 5000에 머문다. */
  frontBp: number;
  /** 남은 성벽. 야전은 0 */
  wallBp: number;
  history: ClashRound[];
  result: ClashResult | null;
}
/** 화면에 보내는 상태. 씨앗이 있으면 운과 컴퓨터의 전법을 미리 셈할 수 있어 뺀다. */
export type ClashView = Omit<ClashState, 'seed'>;

/** 전법 하나의 지금 세기와 이유. 갖추지 못해 쓸 수 없는 전법도 available: false로 함께 온다. */
export interface ClashMoveHint {
  /** resolveRound에 넣는 값. 기본 전법이면 move와 같다. */
  choice: ClashChoice;
  /** 이기고 지는 것을 가리는 기본 전법 */
  move: ClashMove;
  /** 화면에 쓰는 이름. 예: 돌격 */
  name: string;
  /** 한 줄 설명 */
  description: string;
  available: boolean;
  /** 지금 세기. 1000이 보통이다. 쓸 수 없으면 0 */
  powerPm: number;
  /** 1120 이상 strong, 880 이하 weak */
  grade: 'strong' | 'normal' | 'weak';
  /** 앞 국면에 써서 쉬는 전법이다. 야전은 쓸 수 있지만 세기가 10분의 1이고, 공성은 available도 false다. */
  tired: boolean;
  /** 세기가 오르내린 까닭이나 쓸 수 없는 까닭. 짧은 문장 0~4개 */
  reasons: string[];
  /** 이 전법이 이기는 상대의 전법과 지는 상대의 전법 */
  beats: ClashMove[];
  losesTo: ClashMove[];
  /** 비기는 상대의 전법. 야전은 같은 전법, 공성은 출격과 만난 충차, 정란, 땅굴 */
  ties: ClashMove[];
  /** 이 전법을 맡은, 다치지 않은 부장의 번호 */
  aideId: number | null;
  /** 고유 전법이면 그 칸과 효과 문장. 기본 전법은 null */
  signature: { slot: SignatureSlot; effect: string; used: boolean } | null;
}
/** 부장이 이번 국면에 권하는 전법. 고르는 사람은 대장이다. */
export interface ClashAdvice {
  aideId: number;
  choice: ClashChoice;
  /** 권하는 전법. 고유 전법이면 그것이 따르는 기본 전법 */
  move: ClashMove;
  /** 부장이 대장에게 하는 말. 마침표까지 들어 있다. */
  reason: string;
}

export type ClashPlace =
  | 'attackCamp'
  | 'attackLine'
  | 'center'
  | 'defendLine'
  | 'defendCamp'
  | 'gate'
  | 'wallTop'
  | 'wallFoot'
  | 'underground';
export type ClashEventKind =
  /** 한 부대가 자기 전법을 펴기 시작한다. move에 전법이 있다. */
  | 'deploy'
  /** 전법을 맡은 부장이 앞장선다. side와 move가 있고 amount는 부장의 번호 */
  | 'aide'
  /** 앞장선 부장이 다쳤다. amount는 부장의 번호 */
  | 'wounded'
  /** 전법이 통했다: 운제가 걸린다, 충차가 성문을 때린다, 돌격이 뚫는다 */
  | 'strike'
  /** 맞수에 막혔다: 운제가 탄다, 충차가 부서진다, 굴이 끊긴다 */
  | 'blocked'
  /** 비겼다. 야전은 같은 전법끼리 맞붙었고 공성은 출격한 기병이 병기를 막아 세웠다 */
  | 'even'
  /** 두 장수가 맞섰다. side가 이긴 쪽, amount가 진 쪽이 잃은 사기 */
  | 'duel'
  /** side의 병력이 amount명 줄었다 */
  | 'losses'
  /** side의 병력이 amount명 돌아왔다 */
  | 'recover'
  /** side의 사기가 amount만큼 변했다(음수면 떨어졌다) */
  | 'morale'
  /** 전선이 amount(만분율)만큼 움직였다. 양수면 공격이 밀었다 */
  | 'front'
  /** 성벽이 amount(만분율)만큼 변했다. 음수면 무너졌다 */
  | 'wall'
  /** side가 무너져 달아난다 */
  | 'rout'
  /** 싸움이 끝났다. side가 이긴 쪽 */
  | 'end';
/** 화면이 그릴 장면 사건. at 순서로 정렬되어 있다. 결과를 바꾸지 않으므로 건너뛰어도 된다. */
export interface ClashEvent {
  /** 국면이 시작된 뒤의 밀리초. 한 국면은 CLASH_SCENE_MS 안에 끝난다. */
  at: number;
  kind: ClashEventKind;
  place: ClashPlace;
  side: ClashSide | null;
  move: ClashMove | null;
  /** 고유 전법을 펴는 deploy에만 그 칸이 있다. */
  signature?: SignatureSlot;
  amount: number;
  /** 움직임을 줄인 화면과 화면 낭독기에 쓰는 문장 */
  text: string;
}

export interface ClashResolution {
  state: ClashState;
  events: ClashEvent[];
}
export type ClashLevel = 'easy' | 'normal';

/** 잘못된 설정이면 Error를 던진다. */
export type CreateClash = (setup: ClashSetup) => ClashState;
/** 지금 쓸 수 있는 전법. 공성은 앞 국면에 쓴 전법을 다시 쓸 수 없다. 끝난 싸움이면 빈 목록 */
export type LegalMoves = (state: ClashView, side: ClashSide) => ClashChoice[];
/** 그쪽의 다섯 기본 전법에 이어 가진 고유 전법을 늘 같은 차례로 돌려준다. 이미 쓴 것도 함께 온다. */
export type MoveHints = (state: ClashView, side: ClashSide) => ClashMoveHint[];
/** 국면 하나를 편다. 받은 상태는 고치지 않는다. 쓸 수 없는 전법이나 끝난 싸움이면 Error를 던진다. */
export type ResolveRound = (state: ClashState, attack: ClashChoice, defend: ClashChoice) => ClashResolution;
/** 상대가 이번에 고른 전법을 받지 않는다. 끝난 싸움이면 Error를 던진다. */
export type ChooseComputerMove = (state: ClashState, side: ClashSide, level: ClashLevel) => ClashChoice;
/** 다치지 않은 부장마다 하나씩 권한다. 같은 국면이면 답이 같다. 끝난 싸움이면 빈 목록 */
export type AdviseMoves = (state: ClashState, side: ClashSide) => ClashAdvice[];
/** 화면에 보낼 상태를 만든다. */
export type ViewClash = (state: ClashState) => ClashView;
