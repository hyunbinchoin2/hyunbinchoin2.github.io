/* 미니게임 목록
   새 게임을 붙일 때: 여기에 한 칸을 더하고, games/<id>/game.js를 만들고,
   DB의 game_defs에 같은 id로 한 줄을 넣습니다(README '미니게임에 새 게임 붙이기'). */
window.N2G_CATALOG = [
  {
    id: 'slitherlink',
    name: '슬리더링크',
    tagline: '숫자를 보고 점을 이어 하나의 고리를 만드는 논리 퍼즐',
    rules: [
      '점과 점 사이에 선을 그어 끊기지 않는 고리 하나를 만듭니다.',
      '칸의 숫자는 그 칸을 둘러싼 네 변 가운데 선이 지나가는 변의 수입니다.',
      '고리는 갈라지거나 겹치지 않고, 숫자가 없는 칸은 몇 개든 괜찮습니다.',
      '변을 누르면 선 → X(선이 없다는 표시) → 빈칸 순서로 바뀝니다. 점에서 점으로 끌면 선이 이어집니다.',
    ],
    score: 'time',   // 'time': 빠를수록 좋은 기록(DB game_defs.lower_is_better = true) / 'points': 높을수록 좋은 점수(false)
    levels: [
      { id: 'easy', name: '쉬움', note: '5×5' },
      { id: 'normal', name: '보통', note: '7×7' },
      { id: 'hard', name: '어려움', note: '10×10' },
    ],
    src: 'slitherlink/game.js',
  },
];
