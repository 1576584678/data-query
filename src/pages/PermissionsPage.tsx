import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Eye,
  LoaderCircle,
  LockKeyhole,
  Plus,
  Save,
  ShieldCheck,
} from "lucide-react";
import { api } from "../api";
import { LoadingState, PageHeader } from "../components";
import type { PermissionPolicy } from "../types";

const permissionRows = [
  { role: "业务人员", query: true, confirm: true, semantic: false, audit: false },
  { role: "数据分析师", query: true, confirm: true, semantic: false, audit: false },
  { role: "数据管理员", query: true, confirm: true, semantic: true, audit: false },
  { role: "审计合规", query: false, confirm: false, semantic: false, audit: true },
];

const roleOptions = [
  ["business_user", "业务人员"],
  ["analyst", "数据分析师"],
  ["data_admin", "数据管理员"],
  ["auditor", "审计合规"],
] as const;

type PolicyForm = {
  role_id: string;
  scope: string;
  row_predicate: string;
  masked_columns: string;
};

const emptyPolicy: PolicyForm = {
  role_id: "business_user",
  scope: "department",
  row_predicate: "",
  masked_columns: "",
};

function policyToForm(policy: PermissionPolicy): PolicyForm {
  return {
    role_id: policy.role_id,
    scope: policy.scope,
    row_predicate: policy.row_predicate,
    masked_columns: policy.masked_columns.join(", "),
  };
}

export function PermissionsPage() {
  const queryClient = useQueryClient();
  const bootstrap = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap });
  const sources = useQuery({ queryKey: ["dataSources"], queryFn: api.dataSources });
  const [dataSourceId, setDataSourceId] = useState<string | null>(null);
  const [selectedPolicyId, setSelectedPolicyId] = useState<string | null>(null);
  const [form, setForm] = useState<PolicyForm>(emptyPolicy);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!dataSourceId && sources.data?.items[0]) {
      setDataSourceId(
        bootstrap.data?.active_data_source_id ?? sources.data.items[0].id,
      );
    }
  }, [bootstrap.data?.active_data_source_id, dataSourceId, sources.data?.items]);

  const policies = useQuery({
    queryKey: ["permissionPolicies", dataSourceId],
    queryFn: () => api.permissionPolicies(dataSourceId),
    enabled: Boolean(dataSourceId),
  });

  useEffect(() => {
    setSelectedPolicyId(null);
  }, [dataSourceId]);

  useEffect(() => {
    const first = policies.data?.items[0];
    if (!selectedPolicyId && first) {
      setSelectedPolicyId(first.id);
      setForm(policyToForm(first));
    }
  }, [policies.data?.items, selectedPolicyId]);

  const savePolicy = useMutation({
    mutationFn: () => {
      if (!dataSourceId) throw new Error("请先选择数据源。");
      return api.savePermissionPolicy({
        data_source_id: dataSourceId,
        role_id: form.role_id,
        scope: form.scope,
        row_predicate: form.row_predicate.trim(),
        masked_columns: form.masked_columns
          .split(/[,，\n]/)
          .map((item) => item.trim())
          .filter(Boolean),
      });
    },
    onSuccess: (policy) => {
      setSelectedPolicyId(policy.id);
      setForm(policyToForm(policy));
      setSavedMessage("权限策略已保存。");
      queryClient.invalidateQueries({ queryKey: ["permissionPolicies", dataSourceId] });
      queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    },
    onError: (error) => {
      setSavedMessage(error instanceof Error ? error.message : "权限策略保存失败。");
    },
  });

  if (bootstrap.isLoading || sources.isLoading) {
    return <LoadingState label="正在加载权限策略" />;
  }

  return (
    <div className="page-container">
      <PageHeader
        eyebrow="数据治理"
        title="权限中心"
        description="按数据源维护角色级行过滤和字段脱敏策略。检索、SQL Guard、执行与展示使用同一策略快照。"
        actions={
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              setSelectedPolicyId(null);
              setForm(emptyPolicy);
              setSavedMessage(null);
            }}
            disabled={!dataSourceId}
          >
            <Plus size={16} aria-hidden="true" />
            新增策略
          </button>
        }
      />

      <div className="permission-summary-grid">
        <section className="summary-band">
          <ShieldCheck size={20} aria-hidden="true" />
          <div>
            <strong>当前用户数据范围</strong>
            <span>
              {bootstrap.data?.user.data_scope ?? "本部门"}，角色：
              {bootstrap.data?.user.roles.join("、")}
            </span>
          </div>
        </section>
        <section className="summary-band">
          <LockKeyhole size={20} aria-hidden="true" />
          <div>
            <strong>只读执行边界</strong>
            <span>独立只读连接、AST 白名单和查询超时共同约束</span>
          </div>
        </section>
        <section className="summary-band">
          <Eye size={20} aria-hidden="true" />
          <div>
            <strong>敏感字段</strong>
            <span>脱敏列不进入模型上下文和默认结果展示</span>
          </div>
        </section>
      </div>

      <section className="data-panel">
        <div className="section-heading">
          <div>
            <h2>数据权限策略</h2>
            <p>行级条件按角色保存；列级脱敏按字段名配置。</p>
          </div>
          <select
            className="compact-select"
            value={dataSourceId ?? ""}
            onChange={(event) => setDataSourceId(event.target.value || null)}
            aria-label="选择权限数据源"
          >
            {(sources.data?.items ?? []).map((source) => (
              <option value={source.id} key={source.id}>
                {source.name}
              </option>
            ))}
          </select>
        </div>
        <div className="table-scroller">
          <table className="management-table permission-table">
            <thead>
              <tr>
                <th>角色</th>
                <th>范围</th>
                <th>行级条件</th>
                <th>脱敏字段</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              {(policies.data?.items ?? []).map((policy) => (
                <tr
                  key={policy.id}
                  className={selectedPolicyId === policy.id ? "selected-row" : ""}
                  onClick={() => {
                    setSelectedPolicyId(policy.id);
                    setForm(policyToForm(policy));
                    setSavedMessage(null);
                  }}
                >
                  <td>
                    <strong>
                      {roleOptions.find(([id]) => id === policy.role_id)?.[1] ??
                        policy.role_id}
                    </strong>
                    <span className="table-subline">{policy.role_id}</span>
                  </td>
                  <td>{policy.scope}</td>
                  <td className="definition-cell">
                    <code>{policy.row_predicate || "无附加条件"}</code>
                  </td>
                  <td>{policy.masked_columns.join(", ") || "无"}</td>
                  <td>{new Date(policy.updated_at).toLocaleString("zh-CN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="permission-config-grid">
        <section className="policy-editor">
          <div className="admin-section-heading">
            <div>
              <span className="eyebrow">策略编辑</span>
              <h2>{selectedPolicyId ? "编辑数据策略" : "新增数据策略"}</h2>
            </div>
            <LockKeyhole size={20} aria-hidden="true" />
          </div>
          <div className="form-grid">
            <label className="form-field">
              <span>角色</span>
              <select
                value={form.role_id}
                onChange={(event) =>
                  setForm((current) => ({ ...current, role_id: event.target.value }))
                }
              >
                {roleOptions.map(([id, label]) => (
                  <option value={id} key={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field">
              <span>数据范围</span>
              <select
                value={form.scope}
                onChange={(event) =>
                  setForm((current) => ({ ...current, scope: event.target.value }))
                }
              >
                <option value="department">本部门</option>
                <option value="self">仅本人</option>
                <option value="all">全部授权数据</option>
                <option value="custom">自定义</option>
              </select>
            </label>
            <label className="form-field span-2">
              <span>行级条件</span>
              <textarea
                className="mono-input"
                rows={3}
                value={form.row_predicate}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    row_predicate: event.target.value,
                  }))
                }
                placeholder="o.department_id = :user.department_id"
              />
            </label>
            <label className="form-field span-2">
              <span>脱敏字段（逗号分隔）</span>
              <input
                value={form.masked_columns}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    masked_columns: event.target.value,
                  }))
                }
                placeholder="customer_id, phone, email"
              />
            </label>
          </div>
          {savedMessage ? (
            <p
              className={
                savedMessage.includes("失败") ? "form-error" : "form-success"
              }
            >
              {savedMessage}
            </p>
          ) : null}
          <div className="form-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => savePolicy.mutate()}
              disabled={!form.role_id || savePolicy.isPending}
            >
              {savePolicy.isPending ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Save size={16} />
              )}
              保存策略
            </button>
          </div>
        </section>

        <section className="policy-matrix-panel">
          <div className="admin-section-heading">
            <div>
              <span className="eyebrow">功能权限</span>
              <h2>角色能力矩阵</h2>
            </div>
            <ShieldCheck size={20} aria-hidden="true" />
          </div>
          <div className="table-scroller">
            <table className="management-table permission-table">
              <thead>
                <tr>
                  <th>角色</th>
                  <th>问数</th>
                  <th>确认执行</th>
                  <th>语义配置</th>
                  <th>审计</th>
                </tr>
              </thead>
              <tbody>
                {permissionRows.map((row) => (
                  <tr key={row.role}>
                    <td>
                      <strong>{row.role}</strong>
                    </td>
                    {[row.query, row.confirm, row.semantic, row.audit].map(
                      (allowed, index) => (
                        <td key={index}>
                          {allowed ? (
                            <span className="permission-yes">
                              <Check size={14} aria-hidden="true" /> 允许
                            </span>
                          ) : (
                            <span className="permission-no">—</span>
                          )}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
