import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import { useDeleteCredential, useCredentials } from '@/api/credentials';
import { useProjects } from '@/api/projects';
import CredentialFormModal from './CredentialFormModal';
import { credentialAuthLabel, credentialTypeLabel } from './credentialLabels';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { DataTable, type DataTableColumn } from '@/components/app/data-table';
import { EmptyState } from '@/components/app/empty-state';
import { ErrorState } from '@/components/app/error-state';
import type { CredentialView } from '@/types';

interface CredentialsModalProps {
  open: boolean;
  /** 打开时默认选中的项目（从服务器表单入口带入） */
  initialProjectId?: string;
  onClose: () => void;
}

/**
 * 凭据管理弹窗：按项目列出凭据并支持增删改（仅管理员入口可达）。
 *
 * 设计决策：
 * - 凭据归属项目目录，所以必须先选项目再操作；默认选中传入的项目，减少一次选择。
 * - 明文密码永不回传，列表只展示"密码已保存/未配置"状态，降低误以为可查看明文的预期。
 * - 删除是破坏性操作：ConfirmDialog（AlertDialog）二次确认 + 被 agent 引用时后端 409
 *   兜底并展示原因。
 * - v2 (2026-12): AntD Modal/Table/Popconfirm → Dialog + DataTable + ConfirmDialog，
 *   成功/失败提示由本组件用 sonner toast 展示（API 层不依赖 UI）。
 */
export default function CredentialsModal({ open, initialProjectId, onClose }: CredentialsModalProps) {
  const [projectId, setProjectId] = useState<string | undefined>(initialProjectId);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CredentialView | null>(null);

  const { data: projects } = useProjects(open);
  const { data: credentials, isLoading, isError, error } = useCredentials(projectId, open);
  const deleteCredential = useDeleteCredential();

  useEffect(() => {
    if (!open) return;
    if (initialProjectId) {
      setProjectId(initialProjectId);
    } else if (!projectId && projects?.length) {
      setProjectId(projects[0].id);
    }
  }, [open, initialProjectId, projects, projectId]);

  const currentProject = projects?.find((p) => p.id === projectId);

  const handleDelete = async (cred: CredentialView) => {
    try {
      await deleteCredential.mutateAsync({ projectId: projectId!, credentialId: cred.id });
      toast.success(`凭据 ${cred.id} 已删除`);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '删除凭据失败');
    }
  };

  const columns: DataTableColumn<CredentialView>[] = [
    {
      id: 'id',
      header: 'ID',
      headerClassName: 'w-44',
      cell: (record) => (
        <div className="flex items-center gap-1.5">
          <span className="text-foreground">{record.id}</span>
          {record.source_file?.includes('/') && (
            <Badge variant="secondary">{record.source_file.split('/').pop()}</Badge>
          )}
        </div>
      ),
    },
    {
      id: 'name',
      header: '名称',
      headerClassName: 'w-36',
      cell: (record) => record.name || '—',
    },
    {
      id: 'type',
      header: '认证方式',
      headerClassName: 'w-40',
      cell: (record) => (
        <div className="flex flex-col gap-0.5 whitespace-normal">
          <span className="text-foreground">{credentialTypeLabel(record.type)}</span>
          <span className="text-xs text-muted-foreground">{credentialAuthLabel(record)}</span>
        </div>
      ),
    },
    {
      id: 'username',
      header: '登录用户',
      headerClassName: 'w-28',
      cell: (record) => record.username || '—',
    },
    {
      id: 'actions',
      header: '操作',
      headerClassName: 'w-40',
      cell: (record) => (
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`编辑凭据 ${record.id}`}
            onClick={() => {
              setEditing(record);
              setFormOpen(true);
            }}
          >
            <Pencil data-icon="inline-start" />
            编辑
          </Button>
          <ConfirmDialog
            trigger={
              <Button
                type="button"
                variant="destructive"
                size="sm"
                aria-label={`删除凭据 ${record.id}`}
              >
                <Trash2 data-icon="inline-start" />
                删除
              </Button>
            }
            title={`删除凭据 "${record.id}"？`}
            description="删除后引用该凭据的服务器将无法认证，此操作不可恢复。"
            confirmLabel="删除"
            cancelLabel="取消"
            destructive
            onConfirm={() => handleDelete(record)}
          />
        </div>
      ),
    },
  ];

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-base font-semibold">凭据管理</span>
            </DialogTitle>
            <DialogDescription>
              按项目查看和管理服务器登录凭据；密码加密保存，保存后无法查看明文。
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">项目</span>
            <Select
              value={projectId ?? ''}
              onValueChange={(value) => setProjectId(value)}
            >
              <SelectTrigger
                size="sm"
                aria-label="选择项目"
                className="min-w-56"
              >
                <SelectValue placeholder="选择项目" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {(projects ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name || p.workdir}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {currentProject && (
              <span className="text-xs text-muted-foreground">
                保存目录：<code className="font-mono">{currentProject.workdir}/credentials</code>
              </span>
            )}
            <div className="flex-1" />
            <Button
              type="button"
              size="sm"
              disabled={!projectId}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus data-icon="inline-start" />
              新增凭据
            </Button>
          </div>

          {isError ? (
            <ErrorState
              title="无法获取凭据列表"
              description={error instanceof Error ? error.message : '请稍后重试'}
            />
          ) : (
            <DataTable<CredentialView>
              columns={columns}
              data={credentials ?? []}
              rowKey={(row) => row.id}
              loading={isLoading || deleteCredential.isPending}
              aria-label="凭据列表"
              empty={
                <EmptyState
                  compact
                  icon={KeyRound}
                  title="暂无凭据"
                  description="新增后可在服务器配置中引用。"
                />
              }
            />
          )}
        </DialogContent>
      </Dialog>

      <CredentialFormModal
        open={formOpen}
        projectId={projectId ?? ''}
        credential={editing}
        onClose={() => setFormOpen(false)}
      />
    </>
  );
}
