// Original test items, not official benchmark questions or a human IQ scale.
// Design references: https://github.com/suzgunmirac/BIG-Bench-Hard,
// https://arxiv.org/abs/2311.07911, https://livebench.github.io/.
type Answer = null | number | string | boolean | Answer[] | { [key: string]: Answer }
export const reasoningCategories = {
  logic: '逻辑推理',
  math: '数学与概率',
  state: '状态追踪',
  grid: '空间变换',
  data: '数据分析',
  instruction: '指令遵循',
} as const
export type ReasoningCategory = keyof typeof reasoningCategories
export type ReasoningItem = { id: string; category: ReasoningCategory; name: string; question: string; answer: Answer; explanation?: string }
export const BANK_VERSION = 'v1'
type Case = [name: string, question: string, answer: Answer]
const cases: Record<ReasoningCategory, Case[]> = {
  logic: [
    [
      '唯一顺序',
      '将 A、B、C、D、E 各安排一次。B 紧跟 A，D 紧跟 C，A 在 C 之后，E 在 B 之后。返回按顺序排列的 5 个字母的数组。',
      ['C', 'D', 'A', 'B', 'E'],
    ],
    ['布尔电路', 'P 为真、Q 为假、R 为真。求 (P 与 非R) 或 (非Q 与 (P 异或 R)) 的布尔值。', false],
    [
      '集合包含',
      '所有甲类都是乙类；没有乙类是丙类；至少一个丁类是甲类。问：是否必然至少有一个丁类不是丙类？返回布尔值。',
      true,
    ],
    [
      '唯一真话',
      'A 说“钥匙在 B”；B 说“钥匙不在 C”；C 说“钥匙不在 B”。钥匙只在 A、B、C 中一个位置，且只有一句真话。返回位置字母。',
      'C',
    ],
    ['蕴含反推', 'P 成立必有 Q；Q 成立必有 R；R 不成立；S 或 P 至少一个成立。S 是否必然成立？返回布尔值。', true],
  ],
  math: [
    [
      '无放回抽取',
      '袋中只有 4 个蓝球和 3 个白球，等概率连续取两个，不放回。两个颜色相同的概率？返回最简分数字符串。',
      '3/7',
    ],
    ['同余约束', '找出大于 50 且最小的整数 n，使 n 除以 7 余 4，除以 9 余 2。返回整数。', 74],
    [
      '相遇比例',
      '两个等速行进者相距 84 米相向而行，速度分别为 3 米/秒和 4 米/秒。相遇时较慢者走了多少米？返回整数。',
      36,
    ],
    ['递推求项', 'a₁=2，a₂=5，对 n≥3 有 aₙ=2aₙ₋₁−aₙ₋₂+1。求 a₆，返回整数。', 27],
    ['损耗逆推', '一批货先扣去原量的 20%，再扣去剩余的 25%，最后还剩 72 件。原有多少件？返回整数。', 120],
  ],
  state: [
    [
      '交换追踪',
      '从左到右三个盒子最初装 A、B、C。按位置交换：1↔3，再 1↔2，再 2↔3。返回最后从左到右的字母数组。',
      ['B', 'A', 'C'],
    ],
    [
      '队列操作',
      '队列初始为 [2,4,6]（左侧队首）。出队一个；入队 9；把队首移到队尾；再出队一个。返回最终队列数组。',
      [9, 4],
    ],
    [
      '栈回退',
      '栈初始 [1,3]，右侧为栈顶。压入 8；弹出一个；压入 5；把栈顶数加倍；再压入 4。返回从栈底到栈顶的数组。',
      [1, 3, 10, 4],
    ],
    [
      '拼接移动',
      '光标从字符串 ABCDE 的 C 开始。向右一步；删除当前位置字符并将光标移到紧邻右侧；在光标前插入 X。返回最终字符串。',
      'ABCXE',
    ],
    [
      '余额检查',
      '甲 18、乙 11、丙 7。甲给乙 5；丙拿出当前数量的整数一半（向下取整）给甲；乙给丙 4。返回 [甲,乙,丙]。',
      [16, 12, 8],
    ],
  ],
  grid: [
    [
      '矩阵旋转',
      '将矩阵 [[1,2,3],[4,5,6]] 顺时针旋转 90 度。返回旋转后的二维数组。',
      [
        [4, 1],
        [5, 2],
        [6, 3],
      ],
    ],
    [
      '方格导航',
      '从 (0,0) 朝北开始，东为 x 正方向、北为 y 正方向。前进 3；右转前进 2；再右转前进 1；左转前进 4。返回 [x,y]。',
      [6, 2],
    ],
    [
      '镜像再转置',
      '矩阵 [[1,0,2],[3,4,5]] 先将每行左右反转，再沿主对角线转置。返回二维数组。',
      [
        [2, 5],
        [0, 4],
        [1, 3],
      ],
    ],
    [
      '相邻格',
      '3×4 网格的第 2 行第 1 列有一个点（从 1 开始）。将整张网格左右镜像后，该点有几个共边相邻格？不计网格外区域。',
      3,
    ],
    ['坐标变换链', '以原点为中心将点 (2,−3) 逆时针旋转 90 度，再关于 y 轴镜像。返回 [x,y]。', [-3, 2]],
  ],
  data: [
    [
      '表格聚合',
      '订单 [品类,数量,单价] 为 [A,3,7]、[B,2,9]、[A,2,5]、[A,1,8]。只看 A，返回 [总数量,总金额]。',
      [6, 39],
    ],
    [
      '去重计数',
      '记录是 [用户,状态]：[u1,成功]、[u1,成功]、[u2,失败]、[u3,成功]、[u2,成功]。至少有一条成功记录的不同用户数量是多少？',
      3,
    ],
    ['加权均值', '两组测量：[样本数,该组均值]=[3,8]、[5,16]。合并后所有样本的均值？返回数字。', 13],
    [
      '条件分组',
      '每条记录为 [地区,数量]：[N,3]、[S,7]、[N,4]、[S,1]、[E,4]。先排除数量小于 3 的记录，再按地区求和。返回数量合计最大的所有地区，按字典序排列为数组。',
      ['N', 'S'],
    ],
    [
      '表连接',
      '客户 [id,等级] 是 [1,A]、[2,B]、[3,A]。订单 [客户id,金额] 是 [1,7]、[2,12]、[3,15]、[4,7]、[1,2]。只统计能匹配客户且等级为 A 的订单总金额，返回整数。',
      24,
    ],
  ],
  instruction: [
    [
      '固定键与类型',
      '返回对象，只含 keys、enabled 两个键。keys 是数组，包含小写字符串 b、a，各一次，顺序不得更改。enabled 是 JSON 布尔值 false。',
      { keys: ['b', 'a'], enabled: false },
    ],
    ['过滤再反序', '对 [1,2,3,4,5,6,7] 先保留奇数，再去掉 3，最后反转顺序，返回数组。', [7, 5, 1]],
    [
      '大小写与字面量',
      '返回对象，只包含 code 和 count 两个键。code 的值为将 abc 转为大写后在两侧各加一个半角短横线的字符串；count 为数字 3。',
      { code: '-ABC-', count: 3 },
    ],
    ['保留空值', '返回 3 项数组，依次是 JSON 空值、内容为 null 的字符串、JSON 布尔值 true。', [null, 'null', true]],
    [
      '按条件分类',
      '把 [2,3,4,5,6] 中的偶数与奇数分别按原序放入对象的 e 和 o 字段，再加入字段 n 表示原数组长度，不添加任何其他字段。',
      { e: [2, 4, 6], o: [3, 5], n: 5 },
    ],
  ],
}
export const reasoningBank: readonly ReasoningItem[] = (Object.keys(cases) as ReasoningCategory[]).flatMap(category =>
  cases[category].map(([name, question, answer], i) => ({
    id: category + '-' + (i + 1),
    category,
    name,
    question,
    answer,
  })),
)
export const candyReasoningItem: ReasoningItem = {
  id: 'math-candy-shapes',
  category: 'math',
  name: '蒙眼摸糖 · 不同形状配对',
  question:
    '黑袋里有苹果、桃子、西瓜三种口味的糖。圆形各有 7、9、8 颗；五角星形各有 7、6、4 颗（顺序均为苹果、桃子、西瓜）。' +
    '蒙眼取糖，可凭手感选择形状，但无法挑选口味。事先决定各取多少颗圆形和星形。' +
    '最少总共取多少颗才能保证拿到圆形苹果与星形桃子，或圆形桃子与星形苹果？给出简短的保证方案和最小性证明，并提供一个明确的总数。',
  answer: 21,
  explanation:
    '取 9 颗圆形必有苹果或桃子，取 12 颗星形必同时有苹果和桃子。反过来，最多取 20 颗时：圆形不超过 8 颗可全为西瓜；' +
    '圆形取 9 至 15 颗时，星形至多 11 颗，圆形可无桃、星形可无桃；圆形取 16 至 20 颗时，星形至多 4 颗，可全为西瓜。',
}

export type ReasoningVerdict = 'correct' | 'wrong' | 'format'
const canonical = (v: unknown): string => {
  if (typeof v === 'number' && !Number.isFinite(v)) return 'invalid'
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'
  if (v && typeof v === 'object')
    return (
      '{' +
      Object.entries(v)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, val]) => JSON.stringify(k) + ':' + canonical(val))
        .join(',') +
      '}'
    )
  return JSON.stringify(v)
}
export function reasoningPrompt(item: ReasoningItem): string {
  if (item.explanation)
    return item.question + '\n\n只返回 JSON 对象：answer 是整数总数，explanation 是简短的数学论证。不要 Markdown。'
  return item.question + '\n\n只回复一个完整的 JSON 值，遵循题目指定的类型。不要 Markdown、解释或其他文本。'
}
export function gradeReasoning(item: ReasoningItem, reply: string): ReasoningVerdict {
  if (reply.length > 8_000) return 'format'
  try {
    const value = JSON.parse(reply)
    if (item.explanation) {
      if (!value || typeof value !== 'object' || typeof value.explanation !== 'string' || !value.explanation.trim())
        return 'format'
      return typeof value.answer !== 'number' ? 'format' : value.answer === item.answer ? 'correct' : 'wrong'
    }
    return canonical(value) === canonical(item.answer) ? 'correct' : 'wrong'
  } catch {
    return 'format'
  }
}
