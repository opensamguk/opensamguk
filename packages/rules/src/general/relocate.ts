// 이동 명령이 아닌 이유로 거점이 바뀐 장수는 가던 길을 잇지 않는다.
// 길이 남으면 다음 턴에 예턴 대신 그 이동이 실행돼 새 거점을 떠난다.
export function relocateGeneral(general: { cityKey: number; movePath?: number[] }, cityKey: number): void {
  general.cityKey = cityKey;
  delete general.movePath;
}
