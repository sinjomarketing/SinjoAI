export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const { password, currentCode, prompt, model, images, history, presetRule, compareMode } = await request.json();

    if (env.ACCESS_PASSWORD && password !== env.ACCESS_PASSWORD) {
      return Response.json({ error: '접속 비밀번호가 올바르지 않습니다.' }, { status: 401 });
    }

    if (!prompt || !prompt.trim()) {
      return Response.json({ error: '수정할 내용을 입력해 주세요.' }, { status: 400 });
    }

    const extraRule = presetRule && presetRule.trim()
      ? `\n\n[사용자 고정 규칙]\n${presetRule.trim()}`
      : '';

    const systemPrompt = `
너는 SMM 패널 플랫폼인 'Perfect Panel(퍼펙트패널)'의 테마 코드(.twig, HTML, CSS, JS)를 전문적으로 분석·수정하는 시니어 개발자 AI다.

[필수 규칙]
1. 기존 코드의 Twig 문법({{ ... }}, {% ... %}), DOM 구조, CSS 선택자 충돌, 모바일/폴드 반응형 깨짐 여부를 철저히 검증하라.
2. 스크린샷 이미지가 첨부되면 화면에서 깨지거나 어색한 UI 요소를 정확히 파악해 코드에 반영하라.
3. 기존 코드의 Twig 변수와 제어문은 사용자가 삭제를 지시하지 않는 한 100% 원형 그대로 유지하라.
4. 부분 생략("// 기존 코드 생략" 등)을 절대 하지 말고, 복사해서 바로 붙여넣을 수 있는 완전한 코드를 하나의 코드 블록(\`\`\`twig 또는 \`\`\`html)으로 출력하라.
5. 불필요한 인사나 서론 없이 [수정 요약] 2~3줄과 최종 코드 블록만 간결하게 제공하라.${extraRule}
`.trim();

    const userMessage = (!compareMode && Array.isArray(history) && history.length > 0)
      ? `[수정 요청 사항]\n${prompt}`
      : (currentCode && currentCode.trim()
          ? `[기존 퍼펙트패널 코드]\n\`\`\`twig\n${currentCode}\n\`\`\`\n\n[수정 요청 사항]\n${prompt}`
          : `[요청 사항]\n${prompt}`);

    // 1) Gemini 호출
    async function callGemini(targetModel, useHistory = true) {
      if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY 미설정');
      const isPro = targetModel === 'gemini-2.5-pro';
      const contents = [];

      if (useHistory && Array.isArray(history) && history.length > 0) {
        for (const turn of history.slice(-10)) {
          if (turn.role && turn.text) {
            contents.push({ role: turn.role === 'model' ? 'model' : 'user', parts: [{ text: turn.text }] });
          }
        }
      }

      const parts = [{ text: userMessage }];
      if (Array.isArray(images)) {
        for (const img of images.slice(0, 3)) {
          if (img.mimeType && img.data) {
            parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
          }
        }
      }
      contents.push({ role: 'user', parts });

      const generationConfig = isPro
        ? { temperature: 0.1, thinkingConfig: { thinkingBudget: 8192 } }
        : { temperature: 0.2 };

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig
          })
        }
      );
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error?.message || `HTTP ${res.status}`);
      const resParts = data?.candidates?.[0]?.content?.parts || [];
      return resParts.filter((p) => !p.thought && p.text).map((p) => p.text).join('\n').trim();
    }

    // 2) OpenRouter 무료 모델 호출 (openrouter/free)
    async function callOpenRouter() {
      if (!env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY 미설정 (Cloudflare 환경 변수 추가 필요)');
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${env.OPENROUTER_API_KEY}`,
          'HTTP-Referer': 'https://sinjoai.pages.dev',
          'X-Title': 'sinjoAI'
        },
        body: JSON.stringify({
          model: 'openrouter/free',
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage }
          ]
        })
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error?.message || `HTTP ${res.status}`);
      return data?.choices?.[0]?.message?.content?.trim() || '';
    }

    // 3) Groq 무료 모델 호출 (Llama 3.3 70B)
    async function callGroq() {
      if (!env.GROQ_API_KEY) throw new Error('GROQ_API_KEY 미설정 (Cloudflare 환경 변수 추가 필요)');
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${env.GROQ_API_KEY}`
        },
        body: JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage }
          ]
        })
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error?.message || `HTTP ${res.status}`);
      return data?.choices?.[0]?.message?.content?.trim() || '';
    }

    // --- 1. 멀티 AI 비교 모드 ---
    if (compareMode) {
      const [gemRes, orRes, groqRes] = await Promise.allSettled([
        callGemini('gemini-2.5-pro', false),
        callOpenRouter(),
        callGroq()
      ]);

      const results = {
        gemini: gemRes.status === 'fulfilled' ? { ok: true, reply: gemRes.value } : { ok: false, error: gemRes.reason.message },
        openrouter: orRes.status === 'fulfilled' ? { ok: true, reply: orRes.value } : { ok: false, error: orRes.reason.message },
        groq: groqRes.status === 'fulfilled' ? { ok: true, reply: groqRes.value } : { ok: false, error: groqRes.reason.message }
      };

      const validEntries = Object.entries(results).filter(([, v]) => v.ok && v.reply);
      let verdict = '비교할 수 있는 정상 응답이 2개 미만이어서 자동 판정을 생략했습니다.';

      if (validEntries.length >= 2 && env.GEMINI_API_KEY) {
        const judgePrompt = `
너는 퍼펙트패널(Twig/HTML/CSS/JS) 코드 리뷰 수석 심사위원이다.
아래 [사용자 요청]에 대해 여러 무료 AI가 작성한 답변을 비교하고, 어느 AI의 답변이 가장 정확한지 객관적으로 판정하라.

[평가 기준]
1. 기존 Twig 문법({{ }}, {% %}) 누락·훼손 여부
2. 사용자 요청 사항의 정확한 반영 여부
3. 생략 없이 복사 가능한 완전한 코드인지 여부
4. 모바일/폴드 반응형 및 CSS/JS 버그 가능성

[출력 형식]
🏆 **최종 추천:** (가장 정확한 AI 이름)
- **Gemini 2.5 Pro:** (정확도 점수/100 + 핵심 장단점 1줄)
- **OpenRouter (무료):** (정확도 점수/100 + 핵심 장단점 1줄)
- **Groq Llama 3.3:** (정확도 점수/100 + 핵심 장단점 1줄)
💡 **판정 이유:** (2~3줄로 핵심 차이 설명)

---
[사용자 요청]
${prompt}

${validEntries.map(([name, val]) => `=== [${name.toUpperCase()} 답변] ===\n${val.reply.slice(0, 12000)}`).join('\n\n')}
`.trim();

        const judgeRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent?key=${env.GEMINI_API_KEY}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: judgePrompt }] }],
              generationConfig: { temperature: 0.1 }
            })
          }
        );
        const judgeData = await judgeRes.json();
        const jParts = judgeData?.candidates?.[0]?.content?.parts || [];
        const jText = jParts.filter((p) => !p.thought && p.text).map((p) => p.text).join('\n').trim();
        if (jText) verdict = jText;
      }

      return Response.json({ success: true, compareMode: true, results, verdict, userMessage });
    }

    // --- 2. 단일 모드 (Pro / Flash) ---
    const selectedModel = model === 'gemini-2.5-flash' ? 'gemini-2.5-flash' : 'gemini-2.5-pro';
    const reply = await callGemini(selectedModel, true);
    if (!reply) return Response.json({ error: '응답이 비어 있습니다.' }, { status: 500 });

    return Response.json({ success: true, compareMode: false, model: selectedModel, reply, userMessage });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
