use super::*;

struct Candidate {
    owner: String,
    project: String,
    enabled: bool,
    source: String,
    generation: i64,
    revision: u32,
    config: ProjectConfig,
    deadline: Option<String>,
    outcome: Option<String>,
}

impl Coordinator {
    pub(super) async fn recover_on_open(&mut self) -> Result<()> {
        crate::retention::gc(&self.service.projects.database).await?;
        crate::packet_journal::reconcile(&self.service.projects.database).await?;
        crate::anomalies::reconcile(&self.service.projects.database).await?;
        crate::report_artifacts::reconcile(&self.service.projects.database).await?;
        let interrupted = self.service.projects.database.transaction(|tx| {
            let mut statement=tx.prepare("SELECT id,user_id,health_json FROM runs WHERE lifecycle!='finished'").map_err(io_error)?;
            let rows=statement.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
            drop(statement);
            for (id,owner,text) in rows {
                let mut health:RunHealth=serde_json::from_str(&text).map_err(io_error)?;
                health.state=HealthState::Degraded;
                health.reasons.push("host ended while this run was active; data after the last checkpoint may be missing".into());
                tx.execute("UPDATE runs SET lifecycle='finished',outcome='interrupted',endpoints_released=1,health_json=?1,updated_at=?2 WHERE user_id=?3 AND id=?4",params![json!(health).to_string(),timestamp(),owner,id]).map_err(io_error)?;
            }
            let mut statement=tx.prepare("SELECT user_id,id FROM runs WHERE outcome='interrupted' AND NOT EXISTS(SELECT 1 FROM artifact_indices a WHERE a.user_id=runs.user_id AND a.run_id=runs.id AND a.kind='report')").map_err(io_error)?;
            statement.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)
        }).await?;
        for (owner, id) in interrupted {
            self.publish_interrupted(owner, id).await?;
        }
        let candidates=self.service.projects.database.call(|c| {
            let mut statement=c.prepare("SELECT p.user_id,p.id,p.auto_run,r.id,i.control_generation,r.revision,r.frozen_json,r.deadline_at,r.outcome FROM projects p JOIN project_intents i ON i.user_id=p.user_id AND i.project_id=p.id JOIN runs r ON r.user_id=p.user_id AND r.project_id=p.id AND r.id=i.accepted_run_id WHERE i.desired_state='running' ORDER BY p.user_id,p.id").map_err(io_error)?;
            let rows=statement.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,bool>(2)?,r.get::<_,String>(3)?,r.get::<_,i64>(4)?,r.get::<_,u32>(5)?,r.get::<_,String>(6)?,r.get::<_,Option<String>>(7)?,r.get::<_,Option<String>>(8)?))).map_err(io_error)?;
            rows.map(|r| {
                let (owner,project,enabled,source,generation,revision,text,deadline,outcome)=r.map_err(io_error)?;
                Ok(Candidate {owner,project,enabled,source,generation,revision,config:serde_json::from_str(&text).map_err(io_error)?,deadline,outcome})
            }).collect::<Result<Vec<_>>>()
        }).await?;
        for candidate in candidates {
            if !candidate.enabled || candidate.outcome.as_deref() != Some("interrupted") {
                self.recovery_status(&candidate,json!({"status":"skipped","reason":"automatic running is disabled or prior run is complete","sourceRunId":candidate.source}),true).await?;
                continue;
            }
            let remaining = match candidate.deadline.as_ref() {
                Some(text) => {
                    let deadline = chrono::DateTime::parse_from_rfc3339(text).map_err(io_error)?;
                    let milliseconds = (deadline.with_timezone(&chrono::Utc) - chrono::Utc::now())
                        .num_milliseconds();
                    if milliseconds <= 0 {
                        self.recovery_status(&candidate,json!({"status":"skipped","reason":"original deadline elapsed","sourceRunId":candidate.source}),true).await?;
                        continue;
                    }
                    Some(format!("{milliseconds}ms").parse::<jt808_scenario::DurationValue>()?)
                }
                None => None,
            };
            let outcome = self.recover_one(&candidate, remaining).await;
            if let Err(error) = outcome {
                // Exactly one attempt per host startup. Failed preflight is
                // durable and visible, never a tight background retry loop.
                self.recovery_status(
                    &candidate,
                    json!({"status":"failed","sourceRunId":candidate.source,"error":error}),
                    false,
                )
                .await?;
            }
        }
        Ok(())
    }

    async fn recover_one(
        &mut self,
        candidate: &Candidate,
        remaining: Option<jt808_scenario::DurationValue>,
    ) -> Result<()> {
        let recovery = self.service.projects.recovery_config(&candidate.config)?;
        let mut prepared = self.service.projects.prepare(&recovery)?;
        // Plan and freeze the original accepted configuration first, then bound
        // execution by its remaining absolute deadline. A ramp beyond that point
        // is cancelled at the deadline instead of granting a new full duration.
        if let Some(remaining) = remaining {
            prepared.effective.profile.duration = remaining;
        }
        let id = run_identity()?;
        let project = PreparedProject {
            selected: ProjectSelection {
                project_id: candidate.project.clone(),
                revision: candidate.revision,
            },
            config: candidate.config.clone(),
            reservations: plan_reservations(&prepared),
            prepared,
            run_id: id.clone(),
            deadline: candidate.deadline.clone(),
            reference: ReferenceRuntime::new(
                candidate.config.reference.clone().unwrap_or_default(),
                None,
                &self.service.execution_location,
            )?,
        };
        self.check_capacity(std::slice::from_ref(&project))?;
        let group = RunGroupSummary {
            id: identity(),
            request_id: format!("recover-{}", identity()),
            created_at: timestamp(),
            members: vec![RunGroupMember {
                project_id: candidate.project.clone(),
                run_id: Some(id.clone()),
                error: None,
            }],
        };
        let owner = candidate.owner.clone();
        let parent = candidate.source.clone();
        let generation = candidate.generation;
        let selected = project.selected.clone();
        let config = candidate.config.clone();
        let deadline = candidate.deadline.clone();
        let accepted = group.clone();
        self.service.projects.database.transaction(move |tx| {
            let current=summary(tx,&owner,&selected.project_id)?;
            let valid:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM project_intents WHERE user_id=?1 AND project_id=?2 AND desired_state='running' AND accepted_run_id=?3 AND control_generation=?4)",params![owner,selected.project_id,parent,generation],|r|r.get(0)).map_err(io_error)?;
            if !valid || !current.auto_run_on_host_start || current.active_run.is_some() { return Err(conflict("recovery intent changed before acceptance")); }
            persist_accepted_run(tx,&owner,&selected,&id,&config,deadline.as_deref(),&accepted,Some(&parent))?;
            save_group(tx,&owner,&accepted)?;
            save_control(tx,&owner,"recover",json!({"sourceRunId":parent,"controlGeneration":generation.to_string()}),&accepted,&json!(config))?;
            tx.execute("UPDATE project_intents SET recovery_result_json=?1 WHERE user_id=?2 AND project_id=?3 AND accepted_run_id=?4",params![json!({"status":"running","sourceRunId":parent,"runId":id}).to_string(),owner,selected.project_id,id]).map_err(io_error)?;
            Ok(())
        }).await?;
        self.launch(&candidate.owner, project).await;
        Ok(())
    }

    async fn recovery_status(
        &self,
        candidate: &Candidate,
        value: Value,
        clear: bool,
    ) -> Result<()> {
        let owner = candidate.owner.clone();
        let project = candidate.project.clone();
        let generation = candidate.generation;
        self.service.projects.database.transaction(move |tx| {
            tx.execute("UPDATE project_intents SET recovery_result_json=?1,desired_state=CASE WHEN ?2 THEN 'stopped' ELSE desired_state END WHERE user_id=?3 AND project_id=?4 AND control_generation=?5",params![value.to_string(),clear,owner,project,generation]).map_err(io_error)?;
            Ok(())
        }).await
    }

    async fn publish_interrupted(&self, owner: String, id: String) -> Result<()> {
        let selected_id = id.clone();
        let selected_owner = owner.clone();
        let (run, config, snapshot) = self
            .service
            .projects
            .database
            .call(move |c| {
                let run = run_summary(c, &selected_owner, &selected_id)?;
                let (text, checkpoint): (String, Option<String>) = c
                    .query_row(
                        "SELECT frozen_json,checkpoint_json FROM runs WHERE user_id=?1 AND id=?2",
                        params![selected_owner, selected_id],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .map_err(io_error)?;
                Ok((
                    run,
                    serde_json::from_str::<ProjectConfig>(&text).map_err(io_error)?,
                    checkpoint
                        .map(|t| serde_json::from_str::<Value>(&t).map_err(io_error))
                        .transpose()?
                        .unwrap_or(Value::Null),
                ))
            })
            .await?;
        let report = json!({"formatVersion":1,"runId":id,"startedAt":run.created_at,"endedAt":run.updated_at,"outcome":"interrupted","effectiveConfig":config.profile,"groupPlan":[],"environment":{"executionLocation":self.service.execution_location},"metrics":snapshot.pointer("/metrics/total/traffic").cloned().unwrap_or_else(||json!({})),"terminals":[],"failures":[],"droppedEvents":run.health.dropped_observations,"droppedFailureSamples":0,"lastSavedAt":run.health.last_persisted_at,"historyGap":true});
        let _: RunReport = serde_json::from_value(report.clone()).map_err(io_error)?;
        let content = serde_json::to_vec(&report).map_err(io_error)?;
        let published = crate::report_artifacts::publish(
            self.service.projects.database.root().to_owned(),
            id.clone(),
            content,
            0,
        )
        .await?;
        self.service.projects.database.transaction(move |tx| {
            tx.execute("INSERT INTO artifact_indices(id,user_id,project_id,run_id,kind,relative_path,started_at,ended_at,size_bytes,checksum) VALUES (?1,?2,?3,?4,'report',?5,?6,?7,?8,?9)",params![format!("report-{id}"),owner,run.project_id,id,published.relative,run.created_at,run.updated_at,published.size,published.checksum]).map_err(io_error)?;
            Ok(())
        }).await
    }
}
