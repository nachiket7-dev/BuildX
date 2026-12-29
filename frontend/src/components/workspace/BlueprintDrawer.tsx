import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Drawer } from 'vaul';
import { useToast } from '../../hooks/useToast';
import { copyBlueprintJson, downloadBlueprintJsonFile, verifyBlueprintInBuildCoach } from '../../lib/blueprintExport';
import { describeColumn } from '../../lib/schemaRelations';
import type { SavedBlueprint } from '../../lib/types';
import { methodClass } from '../../lib/utils';
import { Button } from '../ui/Button';
import { Copy, FileJson, ShieldCheck, X } from '../ui/icons';

interface BlueprintDrawerProps {
  blueprint: SavedBlueprint;
  blueprintId: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

const Part = ({ title, count, children }: { title: string; count: number; children: ReactNode }) => (
  <section className="min-w-0">
    <h3 className="panel-heading">{title} <span>{count}</span></h3>
    <div className="space-y-2">{children}</div>
  </section>
);

/** The tables and endpoints of the blueprint, to look up while working on the app. */
export function BlueprintDrawer({ blueprint, blueprintId, isOpen, onOpenChange }: BlueprintDrawerProps) {
  const { toast } = useToast();
  const tables = blueprint.schema ?? [];
  const endpoints = blueprint.endpoints ?? [];

  return (
    <Drawer.Root open={isOpen} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="bx-vaul-overlay" />
        <Drawer.Content className="bx-vaul-drawer bx-vaul-drawer--wide" aria-describedby={undefined}>
          <div className="bx-vaul-handle" aria-hidden="true" />
          <div className="bx-vaul-header">
            <Drawer.Title className="bx-vaul-title">Blueprint</Drawer.Title>
            <div className="flex items-center gap-2">
              <Link className="ui-button ui-button--secondary ui-button--sm" to={`/blueprint/${blueprintId}`}>Open project page</Link>
              <Drawer.Close asChild>
                <button type="button" className="ui-icon-button" aria-label="Close blueprint">
                  <X size={18} />
                </button>
              </Drawer.Close>
            </div>
          </div>
          <div className="bx-vaul-body space-y-6">
            <p className="text-ui text-zinc-300 leading-relaxed max-w-prose">{blueprint.description}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Part title="Tables" count={tables.length}>
                {tables.map(({ table, columns }) => (
                  <div key={table} className="p-3 rounded-lg bg-surface-1 border border-default text-xs font-mono">
                    <h4 className="font-semibold text-white mb-1.5">{table}</h4>
                    <dl className="space-y-1">
                      {(columns ?? []).map((column) => (
                        <div key={column.name} className="flex justify-between gap-4">
                          <dt className="text-zinc-300 truncate" title={column.name}>{column.name}</dt>
                          <dd className="text-zinc-400 shrink-0">{describeColumn(column).type}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </Part>
              <Part title="Endpoints" count={endpoints.length}>
                {endpoints.map(({ method, path, description }, index) => (
                  <div key={`${path}-${index}`} className="p-3 rounded-lg bg-surface-1 border border-default flex items-start gap-3">
                    <span className={`endpoint-method ${methodClass(method)}`}>{method}</span>
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-zinc-100 break-all">{path}</p>
                      <p className="text-ui text-zinc-400">{description}</p>
                    </div>
                  </div>
                ))}
              </Part>
            </div>
            <div className="flex flex-wrap gap-2 pt-4 border-t border-default">
              <Button variant="ghost" size="sm" icon={<Copy size={16} />} onClick={() => void copyBlueprintJson(blueprint, blueprintId, toast)}>
                Copy JSON
              </Button>
              <Button variant="ghost" size="sm" icon={<FileJson size={16} />} onClick={() => downloadBlueprintJsonFile(blueprint, blueprintId, toast)}>
                Download blueprint.json
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={<ShieldCheck size={16} />}
                onClick={() => verifyBlueprintInBuildCoach({ blueprint, blueprintId, isPublic: Boolean(blueprint.isPublic), onToast: toast })}
              >
                Verify in Build Coach
              </Button>
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
