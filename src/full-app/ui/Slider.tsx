import type { FocusEventHandler, KeyboardEventHandler, PointerEventHandler } from "react";
import { Slider as RadixSlider } from "radix-ui";
import "./ui.css";

type SliderProps = {
  min: number;
  max: number;
  value: number;
  onValueChange: (value: number) => void;
  "aria-label"?: string;
  "aria-valuetext"?: string;
  "aria-describedby"?: string;
  onFocus?: FocusEventHandler<HTMLSpanElement>;
  onBlur?: FocusEventHandler<HTMLSpanElement>;
  onKeyDown?: KeyboardEventHandler<HTMLSpanElement>;
  onPointerDown?: PointerEventHandler<HTMLSpanElement>;
  onPointerUp?: PointerEventHandler<HTMLSpanElement>;
  onPointerCancel?: PointerEventHandler<HTMLSpanElement>;
  className?: string;
};

/** Shared single-thumb slider. Value props go on the Radix thumb, which owns the slider role. */
export function Slider({ min, max, value, onValueChange, "aria-label": ariaLabel, "aria-valuetext": ariaValueText, "aria-describedby": ariaDescribedBy, onFocus, onBlur, onKeyDown, onPointerDown, onPointerUp, onPointerCancel, className = "" }: SliderProps) {
  return <RadixSlider.Root className={`ui-slider ${className}`.trim()} min={min} max={max} step={1} value={[value]} onValueChange={values => { if (values.length) onValueChange(values[0]); }} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}>
    <RadixSlider.Track className="ui-slider-track">
      <RadixSlider.Range className="ui-slider-range" />
    </RadixSlider.Track>
    <RadixSlider.Thumb className="ui-slider-thumb" aria-label={ariaLabel} aria-valuetext={ariaValueText} aria-describedby={ariaDescribedBy} onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown} />
  </RadixSlider.Root>;
}
