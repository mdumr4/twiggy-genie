export class AppMetrics {
  private readonly toolCounts = new Map<string, number>();
  private readonly toolLatencySumMs = new Map<string, number>();
  private readonly guardrailCounts = new Map<string, number>();
  private totalHttpRequests = 0;

  recordHttpRequest(): void {
    this.totalHttpRequests += 1;
  }

  recordToolCall(toolName: string, latencyMs: number, guardrailCode?: string | null): void {
    this.toolCounts.set(toolName, (this.toolCounts.get(toolName) ?? 0) + 1);
    this.toolLatencySumMs.set(toolName, (this.toolLatencySumMs.get(toolName) ?? 0) + latencyMs);
    if (guardrailCode) {
      this.guardrailCounts.set(guardrailCode, (this.guardrailCounts.get(guardrailCode) ?? 0) + 1);
    }
  }

  renderPrometheus(): string {
    const lines: string[] = [
      '# HELP twiggy_http_requests_total Total HTTP requests handled',
      '# TYPE twiggy_http_requests_total counter',
      `twiggy_http_requests_total ${this.totalHttpRequests}`,
      '# HELP twiggy_mcp_tool_calls_total Total MCP tool calls by tool name',
      '# TYPE twiggy_mcp_tool_calls_total counter',
    ];
    for (const [tool, cnt] of this.toolCounts.entries()) {
      lines.push(`twiggy_mcp_tool_calls_total{tool="${tool}"} ${cnt}`);
    }
    lines.push('# HELP twiggy_mcp_tool_latency_avg_ms Average MCP tool latency in ms');
    lines.push('# TYPE twiggy_mcp_tool_latency_avg_ms gauge');
    for (const [tool, sum] of this.toolLatencySumMs.entries()) {
      const cnt = this.toolCounts.get(tool) ?? 1;
      lines.push(`twiggy_mcp_tool_latency_avg_ms{tool="${tool}"} ${(sum / cnt).toFixed(2)}`);
    }
    lines.push('# HELP twiggy_guardrail_triggers_total Guardrails triggered by code');
    lines.push('# TYPE twiggy_guardrail_triggers_total counter');
    for (const [code, cnt] of this.guardrailCounts.entries()) {
      lines.push(`twiggy_guardrail_triggers_total{code="${code}"} ${cnt}`);
    }
    return `${lines.join('\n')}\n`;
  }
}
