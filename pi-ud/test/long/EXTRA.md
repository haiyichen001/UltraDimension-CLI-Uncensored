25 weighted 加权分析。输入数值 xs 与非负权重 ws 等长。total(xs,ws) 加权总和；average(xs,ws) 加权平均；spread(xs,ws) 加权总体方差；shares(ws) 权重占比数组，权重和零则各占比为零；center(points,ws) 二维点 [x,y] 的加权中心。无权重的平均、方差与中心均返回 null。

26 streak 连续观测。输入为 0/1 数组。ones(xs) 返回连续 1 的半开区间数组；longest(xs) 最长连续 1 长度；trailing(xs) 末尾连续 1 长度；flips(xs) 相邻不同的位置数组，记录后一个下标；bridge(xs,k) 仅将两侧均有 1 且长度不超过 k 的连续 0 全部填成 1。

27 noise 信号。rectify(xs) 绝对值序列；rms(xs) 均方根；power(xs) 平方均值；peaks(xs) 严格高于两侧邻居的下标，不含端点；crossings(xs) 跨过零值的次数，先去掉全部零再计相邻异号。

28 forecast 基线预测。last(xs,n) 重复末值 n 次；season(xs,k,n) 从最后 k 项开头循环输出 n 项，长度不足 k 时空数组；trend(xs,n) 按首末项平均每步差向后推 n 项，仅一项时重复；errors(xs,ys) 等长真实值减预测值的误差数组；mae(xs,ys) 平均绝对误差。

29 probability 离散分布。非负权重 ws。normalize(ws) 和为零时全零；cdf(ws) 归一化后的累计概率；entropy(ws) 以 2 为底的熵，跳过零概率；gini(ws) 杂质 1-各概率平方和；expect(xs,ws) 等长数值期望。后三者总权重为零返回 null。

30 schema 字段检查。输入普通记录数组。required(rows,key) 缺键或为 null 的下标数组；finite(rows,key) 不是有限数值的下标；duplicates(rows,key) 排除每个值首次出现后的重复行下标；unknown(rows,keys) 未列出的键去重保序；validRows(rows,checks) 保留每个谓词都满足的行。

31 sampling 确定性抽样。every(xs,k) 从下标 0 每 k 项取一项；evenly(xs,n) 等距取 n 项，位置四舍五入，含两端，n 为 1 取第一项，n 不超过长度；folds(xs,k) 按下标模 k 分成 k 组；split(xs,n) 前 n 和其余组成二元数组；pairs(xs) 全部 i<j 位置对应的值对，按 i 再 j。

32 search 升序数组二分。lower(xs,x) 返回首个不小于 x 的下标；upper(xs,x) 首个大于 x 的下标，都不存在时返回数组长度；count(xs,x) 出现次数；has(xs,x) 是否出现；between(xs,a,b) 返回半开区间 [a,b) 内元素数组。前四者 O(log n)。

33 matrix 非空矩形数字矩阵。shape(a) 返回 [行数,列数]；rowSums(a) 行和数组；colSums(a) 列和数组；multiply(a,b) 合法维度矩阵乘法；diagonal(a) 从左上角起的主对角元素数组。

34 geography 平面坐标点 [x,y]。bounds(points) 返回 [最小x,最小y,最大x,最大y]；length(points) 不闭合折线总长；area(points) 简单多边形面积非负，自动闭合；translate(points,dx,dy) 平移；inside(p,box) 判断是否在含边界的 bounds 矩形内。空点集边界为 null，长度与面积为 0。

35 ledger 流水。按时间排序记录 {id,delta}。balance(rows,start) 末余额；history(rows,start) 每笔之后的余额数组；byId(rows) 各 id 净变动对象；overdraft(rows,start) 余额严格为负的全部下标；drawdown(rows,start) 从此前最高余额到后续最低余额的最大跌幅，包含起点，返回非负数值。

36 audit 数据比对。输入两张按 id 唯一的 {id,value} 表，值为数值。added(a,b) 新增 id，按 b 序；removed(a,b) 删除 id；changed(a,b) 变更项 [id,旧值,新值] 数组；same(a,b) 数值未变的 id，后三者按 a 序；reconcile(a,b) 返回 {added,removed,changed,same} 四项的数量。
