import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, CustomChart, EffectScatterChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import { GridComponent, TitleComponent, TooltipComponent, LegendComponent, MarkLineComponent, DataZoomComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { LabelLayout } from 'echarts/features';
echarts.use([BarChart, CustomChart, EffectScatterChart, LineChart, PieChart, ScatterChart, GridComponent, TitleComponent, TooltipComponent, LegendComponent, MarkLineComponent, DataZoomComponent, LabelLayout, CanvasRenderer]);

export default function Chart({ option, height = 300, onClick, onZoom, label }) {
  const el = useRef(null), chart = useRef(null), click = useRef(onClick), zoom = useRef(onZoom);
  click.current = onClick; zoom.current = onZoom;
  useEffect(() => {
    const c = echarts.init(el.current); chart.current = c;
    c.on('click', p => click.current && click.current(p));
    c.on('datazoom', () => { const z = zoom.current && c.getOption().dataZoom[0]; if (z) zoom.current(z.startValue, z.endValue); });
    const ro = new ResizeObserver(() => { if (el.current && el.current.clientWidth) c.resize(); });
    ro.observe(el.current);
    return () => { ro.disconnect(); c.dispose(); };
  }, []);
  useEffect(() => {
    // tooltip em texto puro: nomes de cadastro nunca são interpretados como HTML
    chart.current.setOption({ animationDuration: 350, textStyle: { fontFamily: 'Arial, Helvetica, sans-serif' }, ...option,
      tooltip: { renderMode: 'richText', confine: true, ...option.tooltip } }, true);
  }, [option]);
  useEffect(() => { chart.current.resize(); }, [height]);
  return <div ref={el} style={{ height, width: '100%', cursor: onClick ? 'pointer' : 'default' }} role="img" aria-label={label} />;
}
