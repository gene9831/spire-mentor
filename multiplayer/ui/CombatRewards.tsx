import {assetUrl} from '@upstream/api';
import type {ChooseHandler, Option, Step} from '@upstream/api';
import {RewardScene} from '@upstream/components/CardReward';

interface RewardItem {
  index:number;
  name:string;
  type:string;
  image?:string;
  take_option_index?:number;
  skip_option_index?:number;
}

export default function CombatRewards({step,onChoose}:{step:Step;onChoose?:ChooseHandler}) {
  const rewards = step.state.rewards as unknown as RewardItem[];
  const options = (step.state.options ?? []) as (Option & {proceed?:boolean})[];
  const byIndex = new Map(options.map(option => [option.args.option_index,option]));
  const proceed = options.find(option => option.proceed);

  function button(option:Option|undefined, children:React.ReactNode, className:string) {
    if (!option) return null;
    return <button type="button" className={className} data-option-index={String(option.args.option_index)}
      aria-label={option.label} disabled={!onChoose || option.enabled === false}
      onClick={() => onChoose?.(option.action,option.args)}>{children}</button>;
  }

  // rewards_screen.tscn centres a 526 × 640 panel. reward_button.tscn aligns
  // one icon and label per item. Each row keeps the exact engine action index.
  return <RewardScene actName={step.meta.act_name} className="lan-loot">
    <div className="lan-loot-panel">
      <div className="gs-treasure-banner">
        <img src={assetUrl('ui/reward_screen/reward_banner.png')} alt=""/>
        <h2 className="gs-treasure-title">战利品</h2>
      </div>
      <div className="lan-loot-items">
        {rewards.map(item =>
          <div className="lan-loot-row" key={item.index}>
            {button(byIndex.get(item.take_option_index),
              <>{item.image && <img src={item.image} alt=""/>}<span>{item.name}</span></>,
              'lan-loot-take')}
            {button(byIndex.get(item.skip_option_index),'跳过','lan-loot-skip')}
          </div>)}
        {!rewards.length && <p>没有剩余奖励</p>}
      </div>
    </div>
    {button(proceed,proceed?.label,'lan-loot-proceed')}
  </RewardScene>;
}
