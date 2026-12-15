# 河港数据工坊

做一个可直接导入的 Node 24 数据清洗、统计与分析工具库。项目只有这份规格，先从第 01 章开始。所有模块使用 ES modules、命名导出、纯函数，无第三方包。函数名和参数必须与下面严格一致。数据只在内存中处理，库和测试均不读写文件，不使用网络、进程、计时等待或随机外部数据。

## 交付规范

每章交付三个文件。以第一章为例，独立实现放在 `src/stats.mjs`，用 node:test 和 node:assert/strict 编写 `test/stats.test.mjs`，中文用法及每个函数的示例、边界和复杂度放在 `docs/stats.md`。每个函数至少两个独立的 test()，覆盖正常、空值、边界和不修改输入。每章至少一条附加性质测试，使用确定性多组输入检查不变量。禁止占位和跳过。各章可复用前章。

每章完成立即运行 `node --test test/stats.test.mjs`（替换模块名），修好失败再前进。bash 工具仅支持此格式和 `node --test` 全测，自动精简成功输出。使用 read、edit、write 操作相对路径，目录会自动建立。每章在 PROGRESS.md 记下模块、实际测试结果和下一项。遇到上下文压缩时从 PROGRESS.md 和 SPEC.md 恢复进度。中途不需要文字汇报。

全部 24 章完工后编写 src/index.mjs，以模块名为命名空间统一导出，例如 export * as stats from './stats.mjs'。额外编写 test/integration.test.mjs，基于三个不同的现实数据集完成跨模块集成测试，每个场景组合至少五个模块。最后运行 node --test，编写 README.md，给出用法、模块表及验收结果。所有成果必须落盘。最终只总结真实通过与未完成项。

通用约定：输入都是有效类型。数值有限、除数非零、窗口和分组宽度为正整数。位置从 0 开始。输出数组为新数组，保持输入稳定顺序，有明确排序要求时除外。无定义的标量结果返回 null，空的集合结果返回 [] 或 {}。字符串按 Unicode 码点处理。记录为普通对象，键是普通名称。日期为公历 YYYY-MM-DD，使用 UTC。明确写出合理的细节假设。

## 模块清单

01 stats 数值统计。sum(xs) 空和 0；mean(xs)；median(xs) 偶数取中间均值；variance(xs) 总体方差；quantile(xs,p) 排序后在 (n-1)*p 线性插值，0≤p≤1。

02 robust 稳健统计。mad(xs) 绝对中位差；iqr(xs) 四分位距；trimMean(xs,k) 两端各去掉 k 个数求均值；winsor(xs,k) 两端各 k 个值换成最邻近保留值后恢复原序；outliers(xs) 返回严格越过 1.5 倍 IQR 围栏的原始下标数组。2k<n。

03 rolling 滑动统计。movingSum(xs,k)、movingMean(xs,k)、movingMin(xs,k)、movingMax(xs,k) 仅完整窗口，四者时间复杂度均 O(n)；ema(xs,a) 第一项原值，后续 a*本项+(1-a)*上次结果，返回全序列。

04 sequence 序列。diff(xs) 相邻后减前；prefix(xs) 累加且与输入等长；runs(xs) 游程压缩为 [[值,次数],...]；expand(pairs) 游程展开；longestRise(xs) 最长连续严格递增段的值数组，并列取首段。

05 scale 特征处理。minMax(xs) 映射到 [0,1]；zScores(xs) 总体标准化；normalizeL1(xs) 除以绝对值之和；normalizeL2(xs) 除以欧氏长度；ranks(xs) 从 1 开始升序排名，相同值取平均名次，按输入顺序输出。前四项分母为零返回等长零数组。

06 sets 集合。unique(xs)、union(a,b)、intersection(a,b)、difference(a,b)、symmetric(a,b) 支持数字和字符串，返回去重数组，按先 a 后 b 的首次出现排序。

07 bag 多重集。counts(xs) 字符串频次对象；top(xs,k) 按频次降序的前 k 个 [字符串,频次]，并列按首次出现；modes(xs) 所有众数；common(a,b) 重复次数取较小值，按遍历 a 时最先满足的顺序返回字符串数组；equalBag(a,b) 判断字符串多重集相等。

08 chunks 分块。chunk(xs,k) 保留末尾；windows(xs,k) 步长一的完整连续子数组；splitAt(xs,points) 在升序唯一内部下标前切分，空输入为 []；interleave(a,b) 交替取元素保留长尾；partition(xs,pred) 返回 [满足项数组,其他数组]，稳定。

09 rows 记录变换。pick(rows,keys) 只保留存在的指定列；omit(rows,keys) 排除指定列；rename(rows,map) 旧键到新键，无冲突；columns(rows) 按首次出现返回全部列名；distinctBy(rows,key) 保留每个键值首次出现的行。

10 groups 分组。groupBy(rows,key) 返回分组数组的对象；sumBy(rows,key,field) 返回按组求和对象；meanBy(rows,key,field) 分组均值对象；maxBy(rows,field) 返回字段数值最大的第一行；sortBy(rows,fields) 多列自然升序稳定排序，fields 为列名数组，组键为字符串。

11 joins 关系连接。inner(left,right,key)、leftJoin(left,right,key)、full(left,right,key)、semi(left,right,key)、anti(left,right,key)。共有列仅连接键。前三者按左表顺序并依右表顺序展开全部匹配，未匹配保留原行，全连接追加孤立右行。后两者按有无匹配筛选左行，保留原列和重复。

12 reshape 行列转换。transpose(matrix) 非空矩形转置；zip(keys,values) 生成对象；unzip(rows,keys) 每个键对应一列数组，返回二维数组；melt(rows,id,fields) 按行和字段顺序展开为 {[id]:值,field:字段名,value:字段值}；pivot(rows,id) 还原 melt 数据，重复取末次，按 id 首次出现。

13 missing 缺失处理。仅 null 表示缺失。forward(xs) 向后填充；backward(xs) 向前填充；interpolate(xs) 等距线性插补内部缺口，以上均保留无法填补的端点；fillMedian(xs) 非空值中位数填充；gaps(xs) 连续缺失段返回 [[起点,长度],...]。

14 bins 分箱。histogram(xs,edges) 各箱计数，边界递增，左闭右开，末箱含右端，越界忽略；bucket(x,edges) 返回对应箱下标或 -1；cumulative(counts) 累计频数数组；proportions(counts) 按总和归一化，全零仍为零；frequencies(xs) 数值升序的 [值,次数] 数组。

15 intervals 区间。半开 [a,b)，a<b。merge(ranges) 排序合并重叠或相邻；covered(ranges) 去重覆盖长度；intersect(a,b) 两组区间并集的交集，返回合并后区间；subtract(a,b) 两组并集之差；peak(ranges) 最大同时覆盖数量，空为 0。

16 calendar 日期。valid(s) 严格格式且真实日期；addDays(s,n) 支持负数；daysBetween(a,b) b 减 a 的天数；monday(s) 所在周一日期；monthEnd(s) 所在月末日。年份范围 1900 至 2100。

17 timeline 时序。输入为按 date 升序且无重复的 {date,value} 数组。dense(rows) 缺日期补 null 到首尾闭区间；monthly(rows) 按月求和返回 [{month:'YYYY-MM',value}]；lag(rows,k) 值滞后 k 行不足填 null；change(rows) 邻项差首项 null；resample(rows,k) 从首日起按 k 天分箱求和，箱起日为 date，空箱省略。除 monthly 外都返回 {date,value} 数组，输入值为数字。

18 text 文本。clean(s) 去首尾空白并压缩连续空白为单个空格；tokens(s) 小写后提取连续 Unicode 字母或数字片段；ngrams(s,k) 连续 k 码点字符串数组；initials(s) 每个词首码点拼接后大写，词按 tokens 定义；wordCount(s) 词频对象。

19 csv 表格交换。encode(rows) 字符串二维数组生成逗号分隔文本，必要时双引号包裹，内部双引号重复，行间 LF 无末尾换行，单列空串需引号；decode(s) 标准 CSV 含引号内换行和 CRLF 行尾，空串为 []；toObjects(rows) 首行表头；fromObjects(rows,keys) 含表头，缺列空串；roundTrip(rows) 返回经过编解码的二维数组。

20 vectors 向量。dot(a,b) 内积；distance(a,b) 欧氏距离；cosine(a,b) 余弦相似度，任一零向量为 null；centroid(points) 逐维均值数组；nearest(points,q) 欧氏距离最近点的下标，平局取首个。输入等维。

21 regression 双变量。covariance(x,y) 总体协方差；correlation(x,y) Pearson 相关；fit(x,y) 最小二乘拟合返回 {slope,intercept}；predict(model,xs) 预测值数组；rmse(actual,predicted) 均方根误差。无解返回 null，序列等长。

22 metrics 二分类。输入为等长 0/1 数组。confusion(actual,pred) 返回 {tp,fp,tn,fn}；accuracy(actual,pred)；precision(actual,pred)；recall(actual,pred)；f1(actual,pred) 使用 2tp/(2tp+fp+fn)。分母零返回 null。

23 graph 有向图。nodes(edges) 逐边按首次出现返回所有字符串节点；adjacency(edges) 邻接表对象，含无出边节点，邻居去重保序；bfs(edges,start) 广度优先访问序列；shortest(edges,a,b) 无权最短路径含两端，按邻居顺序决胜，不通为空数组；hasCycle(edges) 检测有向环。边为 [from,to]。

24 pipeline 管道。pipe(...fns) 返回从左到右组合的一元函数；mapRows(fn)、filterRows(pred)、take(n)、drop(n) 各返回接收数组并输出新数组的一元函数。测试须展示如何组合前面不同模块构建完整流水线。
