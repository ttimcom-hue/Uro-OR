// 貼上考古題文字自動拆題（quiz-paste.js）測試。只用假題目。用法：node test/quiz-paste-test.js
const assert = require('assert'), P = require('../quiz-paste.js'), eq = assert.deepStrictEqual;
let r = P.parse(`假的考試 第 1 頁
1.關於 Hepatitis A. 的假敘述，下列何者
正確？
(A)甲說法 (B)乙說法
(C)丙說法含 3.5 公分
(D)丁說法
2.下列何者錯誤？
A.one two
three
B.四
C.五
D.六
代號：1234
4、第三題沒有選項
5. 有五個選項？ A、一 B、二 C、三 D、四 E、五`, '1.B 2.D 5.A/C', { topic: '假主題', year: '114' });
eq(r.rows.map(x => [x.no, x.opts.length, x.ans]), [['1', 4, 'B'], ['2', 4, 'D'], ['5', 5, 'A/C']]);
eq(r.rows[0].q, '關於 Hepatitis A. 的假敘述，下列何者正確？'); eq(r.rows[0].opts[2], '丙說法含 3.5 公分'); eq([r.rows[1].opts[0], r.rows[1].opts[3]], ['one two three', '六']); eq(r.bad, [4]);
console.log('✓ 題號、換行接回、題幹裡的字母和小數不會拆錯，拆不開的列出來');
r = P.parse('(B) 1. 題一 (A)甲 (B)乙\n(ＡＣ) 2. 題二 (A)甲 (B)乙 (C)丙\n3. 題三\nA. 甲\nB. 乙\n答案：A\n解析：假解析\n第二行');
eq(r.rows.map(x => x.ans), ['B', 'AC', 'A']); eq(r.rows[2].exp, '假解析第二行'); eq(r.rows[2].opts, ['甲', '乙']);
console.log('✓ 答案寫在題號前面、題目後面、解析');
r = P.parse('1.題\uE18C甲\uE18D乙\uE18E丙\uE18F丁', '題號 第1題\n答案 C'); eq([r.rows[0].opts, r.rows[0].ans], [['甲', '乙', '丙', '丁'], 'C']);
eq(P.answers('1-5 ABCDA 6~8: B C D'), { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'A', 6: 'B', 7: 'C', 8: 'D' });
eq(P.answers('ABC DA'), { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'A' }); eq(P.answers('題號 第1題 第2題 第3題\n答案 B # D\n題號 第4題\n答案 A'), { 1: 'B', 3: 'D', 4: 'A' });
console.log('✓ 各種答案格式：考選部答案表（更正的留空）、範圍、整串');
eq(P.parse('沒有題目的文字').rows, []); eq(P.parse('1.題 (A)甲 (B)乙').noAns, [1]);
console.log('貼上考古題測試全部通過');
