import { Route, Switch } from 'wouter-preact';
import { AnswersPage } from './AnswersPage.tsx';
import { FunPage } from './FunPage.tsx';
import { MakePage } from './MakePage.tsx';
import { PlayPage } from './PlayPage.tsx';
import { PlazaPage } from './PlazaPage.tsx';
import { ResultPage } from './ResultPage.tsx';
import { ReviewPage } from './ReviewPage.tsx';

/** 自己出题的页面：广场、出题、趣味 VCF 生成、做题、收到的答案、批改、看结果 */
export function CustomPages() {
  return (
    <Switch>
      <Route path="/plaza" component={PlazaPage} />
      <Route path="/p/new" component={MakePage} />
      <Route path="/p/fun" component={FunPage} />
      <Route path="/p/:id/answers">{(p) => <AnswersPage key={p.id} id={p.id} />}</Route>
      <Route path="/p/:id/review/:aid">{(p) => <ReviewPage id={p.id} aid={p.aid} />}</Route>
      <Route path="/p/:id/result/:aid">{(p) => <ResultPage id={p.id} aid={p.aid} />}</Route>
      <Route path="/p/:id">{(p) => <PlayPage key={p.id} id={p.id} />}</Route>
    </Switch>
  );
}
