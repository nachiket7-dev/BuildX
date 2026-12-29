import { Fragment, type ReactElement, type ReactNode } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
export interface DropdownItem {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  /** Draws a line above, to set a group of actions apart. */
  separated?: boolean;
}
export interface DropdownProps {
  trigger: ReactElement;
  items: DropdownItem[];
  align?: "left" | "right";
  header?: ReactNode;
}
export function Dropdown({
  trigger,
  items,
  align = "right",
  header,
}: DropdownProps) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>{trigger}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          className="ui-menu"
          align={align === "right" ? "end" : "start"}
          sideOffset={8}
          collisionPadding={12}
        >
          {header && (
            <>
              <div className="ui-menu-header">{header}</div>
              <Menu.Separator className="ui-menu-separator" />
            </>
          )}
          {items.map((item) => (
            <Fragment key={item.label}>
              {item.separated && <Menu.Separator className="ui-menu-separator" />}
              <Menu.Item
                className={`ui-menu-item ${item.danger ? "text-red-300" : ""}`}
                disabled={item.disabled}
                onSelect={item.onClick}
              >
                {item.icon}
                {item.label}
              </Menu.Item>
            </Fragment>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
