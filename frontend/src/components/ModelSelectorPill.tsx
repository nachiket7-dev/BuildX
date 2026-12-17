import { AlertCircle, Check, ChevronDown, Cpu } from "./ui/icons";
import { Dropdown, type DropdownItem } from "./ui/Dropdown";
import { AVAILABLE_MODELS, useModel } from "../hooks/useModel";

export interface ModelSelectorPillProps {
  disabled?: boolean;
  align?: "left" | "right";
  compact?: boolean;
  className?: string;
}

export function ModelSelectorPill({
  disabled = false,
  align = "right",
  compact = false,
  className = "",
}: ModelSelectorPillProps) {
  const { selectedModel, setSelectedModel, providerHealth, isModelConfigured } = useModel();

  const activeModel =
    AVAILABLE_MODELS.find((model) => model.id === selectedModel) ?? AVAILABLE_MODELS[0];
  const activeState = !providerHealth
    ? "pending"
    : isModelConfigured(activeModel.id)
      ? "true"
      : "false";
  const badgeSummary =
    activeModel.id === "pipeline"
      ? "Task routing"
      : activeModel.badge.split(" · ")[0];

  const items: DropdownItem[] = AVAILABLE_MODELS.map((model) => {
    const selected = model.id === selectedModel;
    const configured = isModelConfigured(model.id);
    const unconfiguredConfirmed = Boolean(providerHealth) && !configured && model.id !== "pipeline";
    const icon = selected ? (
      <Check size={14} className="text-indigo-400 shrink-0" />
    ) : unconfiguredConfirmed ? (
      <AlertCircle size={14} className="text-zinc-500 shrink-0" />
    ) : (
      <Cpu size={14} className="text-zinc-400 shrink-0" />
    );
    const statusSuffix = unconfiguredConfirmed ? " (Key needed)" : "";

    return {
      label: `${model.label} (${model.badge})${statusSuffix}`,
      icon,
      disabled: unconfiguredConfirmed,
      onClick: () => setSelectedModel(model.id),
    };
  });

  const pillClassName = [
    "model-selector-pill",
    compact ? "model-selector-pill--compact" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Dropdown
      align={align}
      items={items}
      trigger={
        <button
          type="button"
          className={pillClassName}
          disabled={disabled}
          aria-label={`Select AI model (current: ${activeModel.label})`}
          title={`Model: ${activeModel.label} — ${activeModel.badge}`}
        >
          <Cpu size={compact ? 13 : 14} className="model-selector-pill__icon" aria-hidden />
          <span
            className="model-selector-pill__dot"
            data-configured={activeState}
            aria-hidden
          />
          <span className="model-selector-pill__label">{activeModel.label}</span>
          {!compact && (
            <span className="model-selector-pill__meta">{badgeSummary}</span>
          )}
          <ChevronDown
            size={13}
            className="model-selector-pill__chevron"
            aria-hidden
          />
        </button>
      }
    />
  );
}
