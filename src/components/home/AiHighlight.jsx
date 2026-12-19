import { Link } from 'react-router-dom';
import { MdOutlineManageSearch, MdOutlineScience } from 'react-icons/md';
import { Chevron } from '../ui/SectionTitle';
import Button from '../ui/Button';
import Reveal from '../../motion/Reveal';
import TechChip from '../ui/TechChip';
import { chatbot } from '../../data';
import { useContent } from '../../i18n/content';
import { openBotfolio } from '../../utils/botfolio';
import { lazy } from 'react';
import WhenNear from '../ui/WhenNear';

const ForgeStage = lazy(() => import('./ForgeStage'));

// the console's code loads only as it approaches the viewport
const ApiConsole = lazy(() => import('./ApiConsole'));

const BOT_NAME = chatbot.botName || 'Forge';

const Item = ({ icon, title, body, tags, children }) => {
  const Icon = icon;
  return (
    <li className="flex gap-4 border-t border-separator py-6 first:border-t-0 first:pt-0">
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-fill text-label">
        <Icon className="text-[20px]" aria-hidden />
      </span>
      <div className="min-w-0">
        <h3 className="text-[19px] font-semibold tracking-[-0.02em] text-label">{title}</h3>
        <p className="mt-1.5 text-[15px] leading-relaxed text-label-2">{body}</p>
        {tags?.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <TechChip key={tag} name={tag} />
            ))}
          </div>
        )}
        <div className="mt-3">{children}</div>
      </div>
    </li>
  );
};

/**
 * Home: where LLMs are already in use — TWLM's smart menu search and this
 * site's assistant Forge (with the forge shape as its face) — plus a slot for a public AI demo project.
 */
const AiHighlight = () => {
  const { t, projects } = useContent();
  // TODO(moiez): mark a public AI demo project with "aiDemo": true in its JSON; it appears here once listed
  const demo = projects.find((p) => p.aiDemo);

  return (
    <section className="band-tint w-full px-5 py-20 md:py-28" id="ai">
      <div className="app-container grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <Reveal className="min-w-0">
          <p className="eyebrow mb-3">{t('ai.eyebrow')}</p>
          <h2 className="headline-1 text-label">{t('ai.headline')}</h2>
          <p className="lead mt-4">{t('ai.subtitle')}</p>
          <WhenNear minHeight={340}>
            <ApiConsole />
          </WhenNear>
        </Reveal>
        <div className="min-w-0">
          {/* Forge, the site's assistant, wears the forge shape as its face */}
          <Reveal delay={40} className="mb-10 flex flex-col sm:flex-row items-center sm:items-start gap-5 sm:gap-7 rounded-[28px] ring-1 ring-separator bg-surface p-6 sm:p-7">
            <div className="relative size-[150px] shrink-0">
              <WhenNear minHeight={150}>
                <ForgeStage />
              </WhenNear>
            </div>
            <div className="min-w-0 text-center sm:text-start">
              <h3 className="text-[21px] font-semibold tracking-[-0.02em] text-label">{t('ai.botTitle', { name: BOT_NAME })}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-label-2">{t('ai.botBody', { name: BOT_NAME })}</p>
              <div className="mt-3 flex flex-wrap justify-center sm:justify-start gap-1.5">
                {['RAG', 'Groq', 'Gemini'].map((tag) => (
                  <TechChip key={tag} name={tag} />
                ))}
              </div>
              <div className="mt-5">
                <Button onClick={openBotfolio} primary>
                  {t('ai.botCta', { name: BOT_NAME })}
                </Button>
              </div>
            </div>
          </Reveal>
          <Reveal as="ul" delay={80} className="flex flex-col">
            <Item icon={MdOutlineManageSearch} title={t('ai.twlmTitle')} body={t('ai.twlmBody')} tags={['OpenRouter', 'DeepSeek', 'NestJS']}>
              <Link to="/works/twlm-pos" className="link-arrow text-[15px]">
                {t('projects.caseStudy')}
                <Chevron />
              </Link>
            </Item>
            {demo && (
              <Item icon={MdOutlineScience} title={demo.title} body={demo.subtitle}>
                <Link to={`/works/${demo.id}`} className="link-arrow text-[15px]">
                  {t('projects.learnMore')}
                  <Chevron />
                </Link>
              </Item>
            )}
          </Reveal>
        </div>
      </div>
    </section>
  );
};

export default AiHighlight;
