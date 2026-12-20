# CreateRate

Models Minecraft recipes and parallel production systems so their rates can be analyzed.

## Language

**Natural process**:
A world-driven process that does not require rotational power. It can still use recipe inputs, such as an empty bucket for cow milking. Each independent setup contributes one parallel production unit.

See [natural process rates and setup assumptions](NATURAL-PROCESSES.md).

**Storage pool**:
A resource-specific junction that balances aggregate input and output rates. It does not model stored quantity or capacity.

**Flow channel**:
One parallel transport path on a flow. Each channel adds one funnel and belt's worth of item throughput, or one pump's worth of fluid throughput. CreateRate sizes flows automatically from known rates unless an explicit channel cap is set.
