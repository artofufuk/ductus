interface CheckboxProps {
  label: string;
  title?: string;
  isChecked: boolean;
  isDisabled?: boolean;
  onChange: (isChecked: boolean) => void;
}

export function Checkbox({ label, title, isChecked, isDisabled = false, onChange }: CheckboxProps) {
  return (
    <label className="ai-checkbox" title={title}>
      <input type="checkbox" checked={isChecked} disabled={isDisabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
