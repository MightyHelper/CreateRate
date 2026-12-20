# CreateRate

Models Minecraft recipes and parallel production systems so their rates can be analyzed.

## Language

**Natural process**:
A world-driven process that does not require rotational power. It can still use recipe inputs, such as an empty bucket for cow milking. Each independent setup contributes one parallel production unit.

Growth rates are steady-state estimates at the default random tick speed. Kelp assumes a submerged plant harvested one new segment at a time while keeping the plant able to grow. Sweet berries assume a well-lit bush harvested at full maturity without Fortune: it regrows from age 1 to age 3 and yields 2–3 berries per harvest.

**Storage pool**:
A resource-specific junction that balances aggregate input and output rates. It does not model stored quantity or capacity.

**Flow channel**:
One parallel transport path on a flow. Each channel adds one funnel and belt's worth of item throughput, or one pump's worth of fluid throughput. CreateRate sizes flows automatically from known rates unless an explicit channel cap is set.
