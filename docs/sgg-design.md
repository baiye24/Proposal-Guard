# 场景图生成案例 · 怎样用其他领域的数学结构改进图级训练

**推荐先检验条件化谓词奖励。** 在每对对象最多保留一个谓词的图约束（GC）下，先抽有向边，再对谓词的命中概率求精确期望。保留同一奖励和部署路径，单独检验能否降低训练噪声。下面的推导、论文对照和合成算例可以复查。尚无该方法在真实 VG150 上的训练结果。

| 编号 | 方向 | 适用条件 | 改动与成本 | 本轮创新增量 |
| --- | --- | --- | --- | ---: |
| 1 | **推荐** 条件化谓词奖励 | 同一图中，已抽谓词不改变后续边的分布 | 用条件期望替代谓词抽样，需要构建匹配掩码和保留两条梯度路径 | 6/10 |
| 2 | 有向角色覆盖取证 | 候选边多于视觉预算，多个高分对提供重复信息 | 用新增覆盖分配联合区域读取次数，增加选边开销 | 4/10 |

若希望直接复用已有方法，保留原有 SCST 训练作为对照。两个增量分是依据[工作流中的分项标准](workflow.md)对当前差异的判断。方向 1 可隔离检验一个具体估计量的变化，方向 2 主要是对已有覆盖方法的场景适配。二者都不能据此声称首次提出。

## 首轮如何从不同领域取材

将任务拆成三个问题。第一，GC 选出一条边后会移除该边所有标签，有序动作概率如何计算？第二，多个预测都可能命中同一个真值，怎样避免重复计分？第三，额外的视觉信息该分给谁？

本次用 OpenAlex 按五式各取 50 条，合并重复版本后 242 项。查询分别为 `scene graph generation policy gradient`、`Plackett Luce ranking gradients`、`Rao Blackwellized stochastic gradients`、`submodular probabilistic coverage`、`scene graph relationship proposal network`。另用原文链接补读重要基线。摘要只决定优先查看哪些原文。

| 首轮原文与定位 | 阅读后保留的机制 | 不能照搬的部分 | 迁移分 /90 |
| --- | --- | --- | ---: |
| [Lu 等，ICCV 2021，§4.4.2，式 9–12](https://openaccess.thecvf.com/content/ICCV2021/papers/Lu_Context-Aware_Scene_Graph_Generation_With_Seq2Seq_Transformers_ICCV_2021_paper.pdf#page=6) | 图级 R/mR 奖励，贪心结果作为基线 | 自回归生成会改变后续分布 | 80 |
| [Chen 等，CMAT，§3.2.4，式 8–10](https://openaccess.thecvf.com/content_ICCV_2019/papers/Chen_Counterfactual_Critic_Multi-Agent_Training_for_Scene_Graph_Generation_ICCV_2019_paper.pdf#page=5) | 边缘化对象标签构造反事实基线 | 对象类别近似与精确处理全部谓词有差别 | 68 |
| [Oosterhuis，PL-Rank，§4–5](https://arxiv.org/pdf/2105.00855#page=3) | 剩余总质量归一化、有序采样概率 | 依赖前缀的重复命中不能按固定单项相关度相加 | 85 |
| [Liu 等，ICML 2019，§2–3，式 4、14–15](https://proceedings.mlr.press/v97/liu19c/liu19c.pdf#page=2) | 条件期望、全方差分解、函数自身的导数 | 原算法对高概率项求和并抽取余项，不能直接套到整张图 | 86 |
| [Graph R-CNN，§3.2，式 2–3](https://openaccess.thecvf.com/content_ECCV_2018/papers/Jianwei_Yang_Graph_R-CNN_for_ECCV_2018_paper.pdf#page=6) | 有向关系提议、成对几何去重 | 删除未选边可能损害召回，只改变额外读图机会 | 80 |
| [Welikala 与 Cassandras，§II–III](https://arxiv.org/pdf/2403.14028) | 多传感器的联合探测和最大值覆盖 | 共享特征的边未必独立，最大值代理更容易检验 | 77 |
| [Rawal，§3、定理 4.1–4.2](https://arxiv.org/pdf/2605.25567#page=3) | 仅作反例。摘要命中条件期望和 Rao–Blackwell 化，初筛 50/50 | 连续流形上对空间位置求导，不具备离散选边所需的变量映射 | 18 |

以 Liu 等为例，结构、技术、映射、可行性、证据分别为 5、5、5、4、4。按 25、25、20、15、5 加权得到 86。实际聚合成本还要测，原文实验也未覆盖场景图任务。Rawal 的五项为 1、2、0、0、3，缺少可用映射，因此排除。

## 融合方案 1 · 固定已选边，算出所有谓词的条件贡献

记模型一次前向产生非负的三元组质量 $s_{ek}$。$e$ 是有向对象对，$k$ 是前景谓词。仅考虑有效且总质量为正的边。定义

$$
W_e=\sum_k s_{ek},\qquad p_{ek}=s_{ek}/W_e.
$$

设 $S=(e_1,\ldots,e_K)$ 是无放回抽取的边序列。抽到任意谓词后移除整条边，其余边质量不变。于是

$$
\pi(S,k_{1:K})=
\underbrace{\prod_{t=1}^{K}\frac{W_{e_t}}{\sum_{e\notin S_{<t}}W_e}}_{\pi_E(S)}
\prod_{t=1}^{K}p_{e_t k_t}.
$$

这个分解来自分母只取决于已经移除的边。训练只需对每条边生成一个 Gumbel 扰动。推理仍按 $\max_k s_{ek}$ 排序，直接换成 $W_e$ 会改变部署行为。

**对同一真值索引只计算一次收益。** 令 $H(e,k)$ 为该三元组依据评测器的端点类别、谓词、两端 IoU 所命中的真值索引集合。一个预测可以对应多个真值。对每个真值 $g$ 定义

$$
u_{eg}=\sum_{k:g\in H(e,k)}p_{ek},\qquad
V(S)=\sum_g w_g\left[1-\prod_{e\in S}(1-u_{eg})\right].
$$

例如同一真值被两条边命中的条件概率分别是 0.6、0.5，至少命中一次的概率为 0.8。不同真值之间无需独立。需要的是给定边序列后，各边的标签分布能分解。

按图像召回与类别平均召回等权构造训练奖励。图像 $i$ 有 $n_i$ 条真值，类别 $k$ 有 $n_{ik}$ 条，$q_k$ 为含该类别的有效训练图像比例，$C$ 为前景类别数。均匀采样有效图像时取

$$
w_g=\frac{0.5}{n_i}+\frac{0.5}{Cq_{k_g}n_{i k_g}}.
$$

仅对存在的真值求和，空集合为零。不能用实例频率替换图像出现率。训练图像若非均匀采样，需要校正抽样概率。权重定义取决于实际评测器的聚合口径。

**梯度分两条路径。** 贪心图奖励 $b$ 在这一轮作为停止梯度的基线。与原来相同的常数缩放下，最小化以下代理损失。

$$
L=-\frac{1}{100}\left[V(S)+\operatorname{stopgrad}(V(S)-b)\log\pi_E(S)\right].
$$

第一项让谓词概率得到梯度。第二项让边选择概率得到梯度。若把整个 $V$ 都截断，谓词学习信号会丢失。若第二项再次乘入抽样谓词的对数概率，就重复处理了已经积分掉的动作。

**为何值得试。** 原始单次估计为 $(R-b)\nabla\log\pi(S,k)$。固定相同前向、边序列和基线，对标签求条件期望，恰得 $\nabla V+(V-b)\nabla\log\pi_E$。全方差公式说明同分布、同样本数时，原始未裁剪梯度沿任意固定方向的方差不会增大。优化器更新、单位时间收益和部署召回均需要实验验证。若所有有效边都被选中，且奖励与顺序无关，直接使用 $\nabla V$ 即可。

**适用边界。** 自回归改写后续分数、按抽到的标签再次做 NMS、全局一对一匹配，或在奖励里加入不可分的图规则，均须重新推导。标签集合有多条真值时仍要保留每个真值的索引。

## 融合方案 2 · 固定视觉名额，优先覆盖不同的角色

每轮冻结预测，令 $a_e=o_i o_j r_{ij}$，$v_{ek}=a_e p_{ek}$。边 $i\to j$ 同时向主语槽 $(i,\mathrm{out},k)$ 和宾语槽 $(j,\mathrm{in},k)$ 提供响应 $v_{ek}$，其他槽响应为 0。用 $c$ 表示任一槽，对预算 $|S|\le M$ 求

$$
F(S)=(1-\lambda)\sum_{e\in S}a_e+
\frac{\lambda}{2}\sum_c\max_{e\in S}v_{ec}.
$$

空集最大响应取 0。$\lambda=0$ 回到置信度选边。$0\le\lambda\le1$、非负固定分数下，每个槽的新增响应随已覆盖量增加而递减，可按边际收益贪心选取。这里的次模性只适用于单轮代理目标。所有边都保留轻量预测，仅高成本区域读取使用选中列表。

同一主语、同一谓词的两条边得分 0.9 和 0.8，第三条无重叠边得分 0.7，假设各边谓词概率集中于一个标签。当 $M=2,\lambda=0.5$ 时，先选第一条，再比较第二条的边际收益 0.60 和第三条的 0.70，选择第三条。若同类多个实例都是真实关系，这种偏好可能有害，需要单独看多实例召回。

## 二次检索改变了哪些结论

两次候选补查分别执行四式与三式，每式取 50 条。方向 1 得 200 条，批次内合并后 197 项。方向 2 得 150 条，合并后 142 项。三批累计 600 条返回记录，跨批次有重复。共选取十篇全文进行判读，有些通过已知原文地址补读。

| 方向与查询 | 最接近的工作 | 对主张的处理 |
| --- | --- | --- |
| 1 · `scene graph generation counterfactual marginalization` | CMAT §3.2.4 | 已有按对象标签边缘化的反事实基线，撤回笼统的“首次边缘化” |
| 1 · `sampling without replacement discrete gradient estimator` | [Kool 等，式 19–20、23](https://arxiv.org/pdf/2002.06043#page=6)，82/90 | 双路径梯度已有推导。该文的单个结果可以是一整条序列。图内 K 条边合起来才是一次动作 |
| 1 · `scene graph generation dense relation ranking` | [DSGG，§3.3、§3.5、表 3](https://openaccess.thecvf.com/content/CVPR2024/papers/Hayder_DSGG_Dense_Relation_Transformer_for_an_End-to-end_Scene_Graph_Generation_CVPR_2024_paper.pdf#page=5)，68/90 | 稠密图重评分和三元组去重已存在，不能把部署去重当作贡献 |
| 1 · `Rao Blackwell policy gradient scene graph generation` | 该式返回较多偏题结果 | 没有据此确认首次提出，也不扩大主张 |
| 2 · `scene graph generation subgraph factorization` | [Factorizable Net，§3.3–3.6、表 2](https://openaccess.thecvf.com/content_ECCV_2018/papers/Yikang_LI_Factorizable_Net_An_ECCV_2018_paper.pdf#page=4)，72/90 | 联合区域共享已有先例 |
| 2 · `scene graph relation proposal pruning`、`submodular coverage relationship detection` | Graph R-CNN 与最大值覆盖 | 仅保留固定预算下按有向角色与谓词增量分配视觉名额的适配假设 |

**一个容易迁移错的地方。** 设两条边全部选入，只有第一条必然命中唯一真值，图奖励恒为 1。若把两条边当作两个独立的完整结果，单边命中期望会变成 $W_1/(W_1+W_2)$，等权时是 0.5，且梯度不再为零。这改变了原始目标。

## 可运行的验证与后续判断

执行 [精确枚举](sgg-estimator.mjs)。

~~~sh
node docs/sgg-estimator.mjs
~~~

三条有向边、两个谓词、选两条边，包含重复命中和同对多标签。完整枚举 24 条轨迹，条件化枚举 6 个边序列。期望回报都为 0.521503108。九个 logit 梯度最大差约 1.39×10⁻¹⁷，中心差分最大误差约 8.07×10⁻¹²。单样本、未缩放且未裁剪的梯度协方差迹由 0.057174593 变为 0.008862098。这是特定算例。

真实实验从相同监督检查点分叉，先只改估计器。固定随机种子、数据、评测器、前向次数、完整图抽样数和训练步数。记录梯度方差、GT 可达率、时间和峰值显存。用无额外校准的 SGDet GC mR@100 判断，联合报告 R、F、头中尾、对象 AP。若噪声主要来自选边或漏检，降低谓词方差可能无助于真实准确率。方向 2 另作匹配预算的比较，避免混淆归因。
