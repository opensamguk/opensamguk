import { createRng } from '@opensamguk/shared';
import { expect, it } from 'vitest';
import { commandWorld } from '../../../test/commandFixture';
import { applyEffects } from '../effects';
import { DOMESTIC_SPECS, makeInvestment } from './investment';
import { initialEquipment } from '../../equipment/state';
import { TEST_EQUIPMENT_CONFIG } from '../../equipment/testFixture';

// 기준 09604e71806b1f22012ab6df9026e02085d80a38을 git archive로 풀어 hook 구현 전에 실측했다.
it('T4-18 투자 8종의 여섯 경계 결과·적용 상태·RNG 소비를 보존한다', async () => {
  const actual = [];
  for (const spec of DOMESTIC_SPECS) {
    for (const name of ['일반', '전선', '치명 성공', '치명 실패', '민심 0', '최대치 직전']) {
      const state = commandWorld();
      // 추가 명령 원장이 없는 기존 월드의 값이 그대로여야 한다.
      delete state.nationStrategy!.basic;
      Object.assign(state.logistics!.cities['1']!, { iron: 1000, wood: 1000, horses: 1000 });
      if (name !== '전선') state.diplomacies = [];
      if (name === '민심 0') state.cities[1]!.trust = 0;
      if (name === '최대치 직전') {
        if (spec.field === 'tech') state.nations[1]!.tech = 11999;
        else if (spec.field === 'trust') state.cities[1]!.trust = 99;
        else state.cities[1]![spec.field] = state.cities[1]![`${spec.field}Max`] - 1;
      }
      const before = structuredClone(state);
      const suffix = name === '치명 성공' ? 2 : name === '치명 실패' ? 24 : 0;
      const source = createRng(`t4-18-investment-${suffix}`);
      let calls = 0;
      const rng = {
        ...source,
        next: () => {
          calls++;
          return source.next();
        },
      };
      const result = makeInvestment(spec).execute(state, { generalId: 1 }, {}, rng);
      const applied = applyEffects(state, result.effects);
      expect(state).toEqual(before);
      const bytes = new TextEncoder().encode(JSON.stringify({ result, applied }));
      const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      actual.push({ key: spec.key, name, sha256, calls, next: source.next() });
    }
  }
  expect(actual).toHaveLength(48);
  expect([...new Set(actual.map((value) => value.calls))].sort()).toEqual([2, 3]);
  expect(actual).toMatchInlineSnapshot(`
    [
      {
        "calls": 2,
        "key": "farm",
        "name": "일반",
        "next": 0.11434290511533618,
        "sha256": "a632a57fe6a53090fea9465c89aec00b868daa52bbb23c240a8f960dd3f89f57",
      },
      {
        "calls": 2,
        "key": "farm",
        "name": "전선",
        "next": 0.11434290511533618,
        "sha256": "445c6fd3ea154c49c3cf74bcd4b5e1b0b0b1dff8bd523d27bce600a83b873f00",
      },
      {
        "calls": 3,
        "key": "farm",
        "name": "치명 성공",
        "next": 0.939941311487928,
        "sha256": "bc4567fe590f2f5ddbe10f5cf1ecd2a2bb73206451547444eb6f7c0588582e19",
      },
      {
        "calls": 3,
        "key": "farm",
        "name": "치명 실패",
        "next": 0.9854359365999699,
        "sha256": "c95c8c9b3147b7ef6f24ce92bb7fedb4f4dce5d48376de381feb2771af4b1d84",
      },
      {
        "calls": 2,
        "key": "farm",
        "name": "민심 0",
        "next": 0.11434290511533618,
        "sha256": "56bf8c03038a27d088c45bc83a8c7bd9d8218f93ae7797e0dc39f2f528cab0a2",
      },
      {
        "calls": 2,
        "key": "farm",
        "name": "최대치 직전",
        "next": 0.11434290511533618,
        "sha256": "5605f8b8bc9ff352ceea9d62c46e929c159246ff14433ae049a5aca529e2a2c7",
      },
      {
        "calls": 2,
        "key": "commerce",
        "name": "일반",
        "next": 0.11434290511533618,
        "sha256": "3a17deaa4d63f1be77454c6e9cdf2c534cd8b473a434c279e0836981f1589534",
      },
      {
        "calls": 2,
        "key": "commerce",
        "name": "전선",
        "next": 0.11434290511533618,
        "sha256": "05ef11b48f33178db4aa1ff84c4bfbfd64b328eeebd7197e3fd73ad34bb0a306",
      },
      {
        "calls": 3,
        "key": "commerce",
        "name": "치명 성공",
        "next": 0.939941311487928,
        "sha256": "a0e1a72280ad53d5e481684e5d134971904f47e2588180fbb4231e1418d5ab4a",
      },
      {
        "calls": 3,
        "key": "commerce",
        "name": "치명 실패",
        "next": 0.9854359365999699,
        "sha256": "60e25f4f61a0538c9bb7c32a61eb4ce073c805246b1049f85d3eceee96a6de70",
      },
      {
        "calls": 2,
        "key": "commerce",
        "name": "민심 0",
        "next": 0.11434290511533618,
        "sha256": "2cf4622cbbf59413fe8af4cd6994f35397e260bb930520d0b9df3164be6eeae3",
      },
      {
        "calls": 2,
        "key": "commerce",
        "name": "최대치 직전",
        "next": 0.11434290511533618,
        "sha256": "3ccfe40c1c798d8cd2564b9a6fbff5a63952a7475b7d365ae7f9208518b01488",
      },
      {
        "calls": 2,
        "key": "security",
        "name": "일반",
        "next": 0.11434290511533618,
        "sha256": "9f49b9566a97823a451a241d27dc01e81c77f6911a77ccc41b5c39281ba2e027",
      },
      {
        "calls": 2,
        "key": "security",
        "name": "전선",
        "next": 0.11434290511533618,
        "sha256": "605d0230496b0a1e0a3a85fe9589a950d79ae7c3fa9defb088a77440e929f6b6",
      },
      {
        "calls": 3,
        "key": "security",
        "name": "치명 성공",
        "next": 0.939941311487928,
        "sha256": "dea475ca91c63a22506a2839855afbdb7c4ecd3fadee7e5a28a36c779e285257",
      },
      {
        "calls": 3,
        "key": "security",
        "name": "치명 실패",
        "next": 0.9854359365999699,
        "sha256": "6e55354eff17640d0b3cfa33fc4aee9e63b0a735b8c7301c2ed6849a0937e493",
      },
      {
        "calls": 2,
        "key": "security",
        "name": "민심 0",
        "next": 0.11434290511533618,
        "sha256": "e461b164f162934d128079b1cd80dbce1718e53772243083be92aa6b15e013e0",
      },
      {
        "calls": 2,
        "key": "security",
        "name": "최대치 직전",
        "next": 0.11434290511533618,
        "sha256": "a058ead5309b52daf6198f3cbf9fcc8b05c5b80c3ddabd9145f623f07044ae9f",
      },
      {
        "calls": 2,
        "key": "settle",
        "name": "일반",
        "next": 0.11434290511533618,
        "sha256": "8640562d64027642b67516e0961d3093884e23d29cf473290a8db2813528756a",
      },
      {
        "calls": 2,
        "key": "settle",
        "name": "전선",
        "next": 0.11434290511533618,
        "sha256": "d5cab3b8f97e563b25688bf346a8b8ad6966f862e77f0a17db1a83a2ae55a125",
      },
      {
        "calls": 3,
        "key": "settle",
        "name": "치명 성공",
        "next": 0.939941311487928,
        "sha256": "090f0fc6f8eecb4839a5f98a0712aea680ccae2f503bdcd2cd6f0848fa39dd15",
      },
      {
        "calls": 3,
        "key": "settle",
        "name": "치명 실패",
        "next": 0.9854359365999699,
        "sha256": "35da35d36dd808dbee40fc3dae7175f6bd12b164abdbfe5a4059b76687b553df",
      },
      {
        "calls": 2,
        "key": "settle",
        "name": "민심 0",
        "next": 0.11434290511533618,
        "sha256": "68b306a26f3064da917181dff3e29bcbd4addbfe60192c5a2ed477a0a9996cef",
      },
      {
        "calls": 2,
        "key": "settle",
        "name": "최대치 직전",
        "next": 0.11434290511533618,
        "sha256": "8f67776067c5edb3c86da7149a4789465b30e5d8cea2016afb0c146f5be3521b",
      },
      {
        "calls": 2,
        "key": "goodwill",
        "name": "일반",
        "next": 0.11434290511533618,
        "sha256": "4ba59f50308910e8ac36bb5955ce171f22d1443bbdf375265c323c62a5aa5b9f",
      },
      {
        "calls": 2,
        "key": "goodwill",
        "name": "전선",
        "next": 0.11434290511533618,
        "sha256": "57cc31d4b272f066c92e2d896ff69f2c8a288d1eebb8587110a783b7a839c89d",
      },
      {
        "calls": 3,
        "key": "goodwill",
        "name": "치명 성공",
        "next": 0.939941311487928,
        "sha256": "0c2631ef61e1d23d910c6cdbf9e00ca5e0f339470e768f8bb1a0dcae7d8763cc",
      },
      {
        "calls": 3,
        "key": "goodwill",
        "name": "치명 실패",
        "next": 0.9854359365999699,
        "sha256": "9c1e636f9fc0087466b236db0e2e0a026d517c2b9edc338581882b1b14e0d184",
      },
      {
        "calls": 2,
        "key": "goodwill",
        "name": "민심 0",
        "next": 0.11434290511533618,
        "sha256": "0da76318b7b3095a2a433ab40431ee844f04ed6ac1865c3a1dfedf53b7a3381e",
      },
      {
        "calls": 2,
        "key": "goodwill",
        "name": "최대치 직전",
        "next": 0.11434290511533618,
        "sha256": "7bbfd76075204f0f83090a716073c12d5e1f2eaa781e7f4be9447ceb37ac9301",
      },
      {
        "calls": 2,
        "key": "defence",
        "name": "일반",
        "next": 0.11434290511533618,
        "sha256": "3bf66f549b055a858d5420b57f342756d028bb1c5f998a1b6e8291d2f1e5185b",
      },
      {
        "calls": 2,
        "key": "defence",
        "name": "전선",
        "next": 0.11434290511533618,
        "sha256": "7e68b79a6641d2ebc1d407a6526c7f631d09bac3dfe83d157cce6bc312df1c63",
      },
      {
        "calls": 3,
        "key": "defence",
        "name": "치명 성공",
        "next": 0.939941311487928,
        "sha256": "d95b9ce890484f44b460e9e729c6d1de0efea1a6f5848730abe4915a556f0756",
      },
      {
        "calls": 3,
        "key": "defence",
        "name": "치명 실패",
        "next": 0.9854359365999699,
        "sha256": "c0070b0df748117d6589ab4b906d50e668828d3fe20313b586ca459ef3b03b89",
      },
      {
        "calls": 2,
        "key": "defence",
        "name": "민심 0",
        "next": 0.11434290511533618,
        "sha256": "f00fef5e3b8e30aeb3153e37ebae7c5d31a2cff697080408c02a36d61e5aea71",
      },
      {
        "calls": 2,
        "key": "defence",
        "name": "최대치 직전",
        "next": 0.11434290511533618,
        "sha256": "30017679f54779d8e0ea69d6f0d37f5e1ded8e7ac1ad166b053a553d9373a7e9",
      },
      {
        "calls": 2,
        "key": "wall",
        "name": "일반",
        "next": 0.11434290511533618,
        "sha256": "2fa6e60983d4916d1fb75c31a455ff2063cd484a598dd890417954cff9c794b8",
      },
      {
        "calls": 2,
        "key": "wall",
        "name": "전선",
        "next": 0.11434290511533618,
        "sha256": "334ad632d6e7937b339092cf86fff845a8a55190962c7941aa573f4ef9aa3540",
      },
      {
        "calls": 3,
        "key": "wall",
        "name": "치명 성공",
        "next": 0.939941311487928,
        "sha256": "3f5f481df2112fcd3a4225ab06122ae6a737e5dbf33c9a244a349c025d811f36",
      },
      {
        "calls": 3,
        "key": "wall",
        "name": "치명 실패",
        "next": 0.9854359365999699,
        "sha256": "3b62f1531ae5b158dffc5c629609ebcf090338b278213eeb071c3566c753f408",
      },
      {
        "calls": 2,
        "key": "wall",
        "name": "민심 0",
        "next": 0.11434290511533618,
        "sha256": "1ac5b1aea6eece2d1a4b32741e89e4a0bb55cb45b11f03e7ef489b3fffce77cf",
      },
      {
        "calls": 2,
        "key": "wall",
        "name": "최대치 직전",
        "next": 0.11434290511533618,
        "sha256": "8a40b5ebc8aaf2250b4346ad9b74ef3bd643de84e9beb672e1a56625f5e908db",
      },
      {
        "calls": 2,
        "key": "research",
        "name": "일반",
        "next": 0.11434290511533618,
        "sha256": "0c954d3f8eb95efed516ac75c71080fa0c352b7cb2f99ec9dbcb111617a528dd",
      },
      {
        "calls": 2,
        "key": "research",
        "name": "전선",
        "next": 0.11434290511533618,
        "sha256": "cde789ebc5473fe1b5c82c55775353f8698ea5a07ff54761e85f4d8b1a0ea1b6",
      },
      {
        "calls": 3,
        "key": "research",
        "name": "치명 성공",
        "next": 0.939941311487928,
        "sha256": "58a3b09ac8b5fbdb852d9950fcf686edb8522ad5966374ce9e63f673603fea31",
      },
      {
        "calls": 3,
        "key": "research",
        "name": "치명 실패",
        "next": 0.9854359365999699,
        "sha256": "86cc6d41aff9dad1daf24526861faa3c3d80ba60acdb02b789c985c467fc22fc",
      },
      {
        "calls": 2,
        "key": "research",
        "name": "민심 0",
        "next": 0.11434290511533618,
        "sha256": "b9b8cac917c2e93232ef7530e2d384142cfdb55f18b8dbd98e5edbc9754fbafb",
      },
      {
        "calls": 2,
        "key": "research",
        "name": "최대치 직전",
        "next": 0.11434290511533618,
        "sha256": "81565bed08765e64bc09ef73f78c0f01639603cd234a2a8c940754bf9420e51a",
      },
    ]
  `);
});

it('INT-26 납금박산로는 내정 대성공 구간을 15%p 넓히고 소모되지 않는다', () => {
  const state = commandWorld();
  state.cities[1]!.trust = 100;
  state.equipment = initialEquipment({
    ...TEST_EQUIPMENT_CONFIG,
    treatmentTool: true,
    moraleTool: true,
    rareEquipment: true,
    fullRareEquipment: true,
    rareTools: true,
  });
  const farm = makeInvestment(DOMESTIC_SPECS.find(({ key }) => key === 'farm')!);
  const run = () => {
    const rolls = [0.5, 0.23, 0.5];
    return farm.execute(
      state,
      { generalId: 1 },
      {},
      { ...createRng('rare-domestic-tool'), next: () => rolls.shift()! },
    );
  };
  const without = run();
  state.equipment.generals[1] = { tool: { key: 'tool_08', charges: 1 } };
  const withTool = run();
  const agriculture = (output: ReturnType<typeof run>) => applyEffects(state, output.effects).cities[1]!.agriculture;
  expect(agriculture(withTool)).toBeGreaterThan(agriculture(without));
  expect(applyEffects(state, withTool.effects).equipment?.generals[1]?.tool).toEqual({ key: 'tool_08', charges: 1 });
});
